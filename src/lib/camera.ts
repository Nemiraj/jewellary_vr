import type { TryOnError } from '@/types/tracking';

const PREFERRED_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: 'user' },
    width: { ideal: 1280, max: 1920 },
    height: { ideal: 720, max: 1080 },
    frameRate: { ideal: 30, max: 30 },
  },
};

const FALLBACK_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: 'user',
  },
};

export function mapCameraError(err: unknown): TryOnError {
  const name = err instanceof Error ? err.name : '';

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return {
        code: 'PERMISSION_DENIED',
        title: 'Camera permission denied',
        message:
          'Allow camera access in your browser site settings to use live try-on, or upload a photo instead.',
        canUsePhotoFallback: true,
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'NO_CAMERA',
        title: 'No camera detected',
        message:
          'We could not find a front-facing camera on this device. You can still try on pieces by uploading a photo.',
        canUsePhotoFallback: true,
      };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return {
        code: 'CAMERA_IN_USE',
        title: 'Camera is busy',
        message:
          'Another app or browser tab may be using your camera. Close it and retry, or upload a photo.',
        canUsePhotoFallback: true,
      };
    default:
      return {
        code: 'UNKNOWN',
        title: 'Could not start camera',
        message:
          err instanceof Error && err.message
            ? `Camera initialisation failed (${err.message}). Try again or upload a photo.`
            : 'Camera initialisation failed. Try again or upload a photo.',
        canUsePhotoFallback: true,
      };
  }
}

export class CameraController {
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private requestToken = 0;

  async start(videoEl: HTMLVideoElement): Promise<MediaStream> {
    this.stop();
    const token = ++this.requestToken;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw {
        code: 'UNSUPPORTED_BROWSER',
        title: 'Camera API unavailable',
        message: 'This browser cannot open the camera. Please upload a photo instead.',
        canUsePhotoFallback: true,
      } satisfies TryOnError;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(PREFERRED_CONSTRAINTS);
    } catch (primaryErr) {
      const errName = primaryErr instanceof Error ? primaryErr.name : '';
      if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
        try {
          stream = await navigator.mediaDevices.getUserMedia(FALLBACK_CONSTRAINTS);
        } catch (fallbackErr) {
          throw mapCameraError(fallbackErr);
        }
      } else {
        throw mapCameraError(primaryErr);
      }
    }

    // If stop() or a newer start() was called while awaiting permission, release immediately.
    if (token !== this.requestToken) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      throw new Error('CAMERA_START_CANCELLED');
    }

    this.stream = stream;
    this.videoEl = videoEl;

    // Required attributes for inline autoplay on iPhone Safari & Android Chrome
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.setAttribute('webkit-playsinline', 'true');
    videoEl.muted = true;
    videoEl.autoplay = true;
    videoEl.srcObject = stream;

    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Failed to load video metadata'));
      };
      const cleanup = () => {
        videoEl.removeEventListener('loadedmetadata', onLoaded);
        videoEl.removeEventListener('error', onError);
      };

      if (videoEl.readyState >= 1 && videoEl.videoWidth > 0) {
        resolve();
        return;
      }
      videoEl.addEventListener('loadedmetadata', onLoaded, { once: true });
      videoEl.addEventListener('error', onError, { once: true });
    });

    if (token !== this.requestToken) {
      this.stop();
      throw new Error('CAMERA_START_CANCELLED');
    }

    await videoEl.play();
    return stream;
  }

  stop(): void {
    this.requestToken++;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during teardown
        }
      }
      this.stream = null;
    }

    if (this.videoEl) {
      try {
        this.videoEl.pause();
      } catch {
        // Ignore pause errors
      }
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
  }

  isActive(): boolean {
    return Boolean(this.stream && this.stream.getVideoTracks().some((t) => t.readyState === 'live'));
  }
}
