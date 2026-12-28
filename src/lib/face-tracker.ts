import type {
  FaceLandmarker as FaceLandmarkerType,
  FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';
import { computeAnchorPreviews, computeIrisMetrics, extractHeadPose } from '@/lib/face-math';
import type {
  FaceTrackFrame,
  NormalizedLandmark,
  TrackerLoadProgress,
  TrackingDelegate,
  TrackingInputMode,
  TryOnError,
} from '@/types/tracking';

export const MEDIAPIPE_VERSION = '1.5.0';
export const FACE_LANDMARKER_MODEL_URL =
  'https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task';

const LOCAL_WASM_ROOT = '/mediapipe/wasm';
const CDN_WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;

type VisionModule = typeof import('@mediapipe/tasks-vision');
type FaceLandmarkerInstance = FaceLandmarkerType;

/**
 * MediaPipe's Emscripten WASM module captures `var err = console.error.bind(console)`
 * once during `createFromOptions`, and then prints benign TFLite `INFO:` messages
 * through that captured binding — triggering Next.js 16's red dev error overlay.
 * Wrapping `createFromOptions` lets WASM capture a wrapper that forwards every
 * real error untouched while routing only `INFO: Created TensorFlow Lite...` to
 * `console.debug`, then immediately restores global `console.error`.
 */
async function withWasmStderrFilter<T>(fn: () => Promise<T>): Promise<T> {
  const originalError = console.error;
  const filteredError = (...args: unknown[]) => {
    const first = typeof args[0] === 'string' ? args[0] : '';
    if (first.startsWith('INFO: Created TensorFlow Lite')) {
      console.debug(...args);
      return;
    }
    originalError.apply(console, args);
  };

  console.error = filteredError;
  try {
    return await fn();
  } finally {
    if (console.error === filteredError) {
      console.error = originalError;
    }
  }
}

let cachedModelBytes: Uint8Array | null = null;
let inflightModelFetch: Promise<Uint8Array> | null = null;

async function fetchModelWithProgress(
  onProgress?: (progress: TrackerLoadProgress) => void,
): Promise<Uint8Array> {
  if (cachedModelBytes) {
    onProgress?.({
      phase: 'model',
      percent: 80,
      message: 'Face model ready (cached)',
    });
    return cachedModelBytes;
  }

  if (inflightModelFetch) {
    return inflightModelFetch;
  }

  inflightModelFetch = (async () => {
    const response = await fetch(FACE_LANDMARKER_MODEL_URL, {
      mode: 'cors',
      credentials: 'omit',
      cache: 'force-cache',
    });

    if (!response.ok) {
      throw new Error(`Model download failed (HTTP ${response.status})`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

    if (!response.body) {
      const buf = new Uint8Array(await response.arrayBuffer());
      cachedModelBytes = buf;
      onProgress?.({ phase: 'model', percent: 80, message: 'Face model downloaded' });
      return buf;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (totalBytes > 0) {
          const ratio = Math.min(1, received / totalBytes);
          const percent = Math.round(15 + ratio * 65);
          const mbDone = (received / (1024 * 1024)).toFixed(1);
          const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
          onProgress?.({
            phase: 'model',
            percent,
            message: `Downloading face model (${mbDone} / ${mbTotal} MB)…`,
          });
        } else {
          onProgress?.({
            phase: 'model',
            percent: 50,
            message: `Downloading face model (${(received / (1024 * 1024)).toFixed(1)} MB)…`,
          });
        }
      }
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    cachedModelBytes = merged;
    return merged;
  })();

  try {
    return await inflightModelFetch;
  } finally {
    inflightModelFetch = null;
  }
}

async function resolveVisionFileset(vision: VisionModule) {
  try {
    return await vision.FilesetResolver.forVisionTasks(LOCAL_WASM_ROOT);
  } catch {
    return await vision.FilesetResolver.forVisionTasks(CDN_WASM_ROOT);
  }
}

/**
 * Pure tracking wrapper around MediaPipe FaceLandmarker.
 * - Lazy-loaded only when Try On is opened
 * - Runs on unmirrored video frames (VIDEO mode) or uploaded photos (IMAGE mode)
 * - Attempts GPU delegate first, gracefully falling back to CPU
 * - Completely decoupled from rendering
 */
export class FaceTracker {
  private landmarker: FaceLandmarkerInstance | null = null;
  private visionModule: VisionModule | null = null;
  private currentMode: TrackingInputMode = 'VIDEO';
  private activeDelegate: TrackingDelegate = 'GPU';
  private lastVideoTimestampMs = -1;

  get delegate(): TrackingDelegate {
    return this.activeDelegate;
  }

  get mode(): TrackingInputMode {
    return this.currentMode;
  }

  get isReady(): boolean {
    return this.landmarker !== null;
  }

  async init(
    initialMode: TrackingInputMode,
    onProgress?: (progress: TrackerLoadProgress) => void,
  ): Promise<void> {
    if (this.landmarker) {
      await this.setRunningMode(initialMode);
      onProgress?.({
        phase: 'ready',
        percent: 100,
        message: `Tracking ready (${this.activeDelegate})`,
      });
      return;
    }

    try {
      onProgress?.({
        phase: 'runtime',
        percent: 8,
        message: 'Loading MediaPipe tracking runtime…',
      });

      const [vision, modelBytes] = await Promise.all([
        import('@mediapipe/tasks-vision'),
        fetchModelWithProgress(onProgress),
      ]);
      this.visionModule = vision;

      onProgress?.({
        phase: 'init-gpu',
        percent: 86,
        message: 'Initialising GPU face landmarker…',
      });

      const filesetResolver = await resolveVisionFileset(vision);

      try {
        this.landmarker = await this.createLandmarkerInstance(
          vision,
          filesetResolver,
          modelBytes,
          initialMode,
          'GPU',
        );
        this.activeDelegate = 'GPU';
      } catch (gpuError) {
        console.warn('[FaceTracker] GPU delegate failed, falling back to CPU:', gpuError);
        onProgress?.({
          phase: 'init-cpu',
          percent: 93,
          message: 'GPU unavailable — switching to CPU mode…',
        });

        this.landmarker = await this.createLandmarkerInstance(
          vision,
          filesetResolver,
          modelBytes,
          initialMode,
          'CPU',
        );
        this.activeDelegate = 'CPU';
      }

      this.currentMode = initialMode;
      this.lastVideoTimestampMs = -1;

      onProgress?.({
        phase: 'ready',
        percent: 100,
        message: `Tracking ready (${this.activeDelegate})`,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Unknown error';
      throw {
        code: 'MODEL_LOAD_FAILED',
        title: 'Unable to load face tracking',
        message: `Could not initialise the on-device face model (${detail}). Check your internet connection and retry.`,
        canUsePhotoFallback: false,
      } satisfies TryOnError;
    }
  }

  private async createLandmarkerInstance(
    vision: VisionModule,
    filesetResolver: Awaited<ReturnType<VisionModule['FilesetResolver']['forVisionTasks']>>,
    modelBytes: Uint8Array,
    runningMode: TrackingInputMode,
    delegate: TrackingDelegate,
  ): Promise<FaceLandmarkerInstance> {
    // Always clone the buffer because WASM may detach/transfer the underlying ArrayBuffer
    const bufferCopy = new Uint8Array(modelBytes);

    return withWasmStderrFilter(() =>
      vision.FaceLandmarker.createFromOptions(filesetResolver, {
        baseOptions: {
          modelAssetBuffer: bufferCopy,
          delegate,
        },
        runningMode,
        numFaces: 1,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      }),
    );
  }

  async setRunningMode(mode: TrackingInputMode): Promise<void> {
    if (!this.landmarker || this.currentMode === mode) return;

    try {
      await this.landmarker.setOptions({ runningMode: mode });
      this.currentMode = mode;
      this.lastVideoTimestampMs = -1;
    } catch {
      // Fallback: recreate instance cleanly from cached model bytes
      if (!this.visionModule || !cachedModelBytes) {
        throw new Error('Cannot switch runningMode without loaded runtime');
      }
      this.landmarker.close();
      this.landmarker = null;
      const filesetResolver = await resolveVisionFileset(this.visionModule);
      this.landmarker = await this.createLandmarkerInstance(
        this.visionModule,
        filesetResolver,
        cachedModelBytes,
        mode,
        this.activeDelegate,
      );
      this.currentMode = mode;
      this.lastVideoTimestampMs = -1;
    }
  }

  /**
   * Detects face landmarks on an unmirrored video frame (VIDEO mode).
   */
  detectVideoFrame(video: HTMLVideoElement, nowMs: number): FaceTrackFrame | null {
    if (!this.landmarker || this.currentMode !== 'VIDEO') return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return null;

    // MediaPipe requires strictly increasing integer timestamps in VIDEO mode
    const rawTs = Math.floor(nowMs);
    const ts = rawTs <= this.lastVideoTimestampMs ? this.lastVideoTimestampMs + 1 : rawTs;
    this.lastVideoTimestampMs = ts;

    const result = this.landmarker.detectForVideo(video, ts);
    return this.buildTrackFrame(result, video.videoWidth, video.videoHeight, ts, 'VIDEO');
  }

  /**
   * Detects face landmarks on an unmirrored uploaded photo (IMAGE mode).
   */
  detectPhoto(
    image: HTMLImageElement | HTMLCanvasElement,
    width: number,
    height: number,
  ): FaceTrackFrame | null {
    if (!this.landmarker || this.currentMode !== 'IMAGE') return null;
    if (width <= 0 || height <= 0) return null;

    const result = this.landmarker.detect(image);
    return this.buildTrackFrame(result, width, height, performance.now(), 'IMAGE');
  }

  private buildTrackFrame(
    result: FaceLandmarkerResult,
    sourceWidth: number,
    sourceHeight: number,
    timestampMs: number,
    mode: TrackingInputMode,
  ): FaceTrackFrame {
    const rawLandmarks = result.faceLandmarks?.[0];
    if (!rawLandmarks || rawLandmarks.length === 0) {
      return {
        timestampMs,
        sourceWidth,
        sourceHeight,
        detected: false,
        landmarks: [],
        headPose: { yawDeg: 0, pitchDeg: 0, rollDeg: 0, matrix: null },
        iris: null,
        anchors: null,
        delegate: this.activeDelegate,
        mode,
      };
    }

    const landmarks: NormalizedLandmark[] = rawLandmarks.map((p) => ({
      x: p.x,
      y: p.y,
      z: p.z,
      visibility: p.visibility,
    }));

    const matrixData = result.facialTransformationMatrixes?.[0]?.data;
    const headPose = extractHeadPose(matrixData, landmarks, sourceWidth, sourceHeight);
    const iris = computeIrisMetrics(landmarks, sourceWidth, sourceHeight);
    const anchors = computeAnchorPreviews(landmarks, sourceWidth, sourceHeight);

    return {
      timestampMs,
      sourceWidth,
      sourceHeight,
      detected: true,
      landmarks,
      headPose,
      iris,
      anchors,
      delegate: this.activeDelegate,
      mode,
    };
  }

  dispose(): void {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore close errors
      }
      this.landmarker = null;
    }
    this.lastVideoTimestampMs = -1;
  }
}
