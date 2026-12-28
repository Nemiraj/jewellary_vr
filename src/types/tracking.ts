export interface NormalizedLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface HeadPose {
  /** Left/right head turn in degrees (positive = turning right in camera frame) */
  yawDeg: number;
  /** Up/down head nod in degrees */
  pitchDeg: number;
  /** Sideways head tilt in degrees */
  rollDeg: number;
  /** Raw 4x4 transformation matrix (16 floats) for future Three.js 3D renderer */
  matrix: Float32Array | null;
}

export interface IrisMetrics {
  /** Measured diameter of iris A (landmarks 468-472) in source video/image pixels */
  irisADiameterPx: number;
  /** Measured diameter of iris B (landmarks 473-477) in source video/image pixels */
  irisBDiameterPx: number;
  /** Average iris diameter in source pixels */
  avgDiameterPx: number;
  /** Approximate pixels per millimetre based on 11.7 mm average human iris diameter */
  pxPerMm: number;
  /** Temple-to-temple face width (landmarks 234-454) in source pixels */
  faceWidthPx: number;
}

export interface JewelleryAnchorPreview {
  /** Side face contour near earlobe (subject right / unmirrored image left) */
  earRef177: Point2D;
  /** Estimated earlobe drop point derived from 177 with outward + downward offset */
  earlobeEst177: Point2D;
  /** Side face contour near earlobe (subject left / unmirrored image right) */
  earRef401: Point2D;
  /** Estimated earlobe drop point derived from 401 with outward + downward offset */
  earlobeEst401: Point2D;
  /** Nostril side near landmark 48 */
  nostril48: Point2D;
  /** Nostril side near landmark 278 */
  nostril278: Point2D;
  /** Hairline centre near landmark 10 (maang tikka) */
  hairline10: Point2D;
  /** Chin menton near landmark 152 */
  chin152: Point2D;
  /** Estimated necklace centre below chin */
  necklaceEst: Point2D;
  /** Left & right iris centres (468, 473) */
  irisCenter468: Point2D;
  irisCenter473: Point2D;
}

export type TrackingDelegate = 'GPU' | 'CPU';
export type TrackingInputMode = 'VIDEO' | 'IMAGE';

/**
 * Renderer-agnostic tracking snapshot produced on every processed video frame
 * or uploaded photo. All coordinates are in UNMIRRORED source space; the
 * renderer decides whether to mirror the display output.
 */
export interface FaceTrackFrame {
  timestampMs: number;
  sourceWidth: number;
  sourceHeight: number;
  detected: boolean;
  landmarks: NormalizedLandmark[];
  headPose: HeadPose;
  iris: IrisMetrics | null;
  anchors: JewelleryAnchorPreview | null;
  delegate: TrackingDelegate;
  mode: TrackingInputMode;
}

export type TryOnErrorCode =
  | 'INSECURE_CONTEXT'
  | 'UNSUPPORTED_BROWSER'
  | 'PERMISSION_DENIED'
  | 'NO_CAMERA'
  | 'CAMERA_IN_USE'
  | 'MODEL_LOAD_FAILED'
  | 'PHOTO_DECODE_FAILED'
  | 'UNKNOWN';

export interface TryOnError {
  code: TryOnErrorCode;
  title: string;
  message: string;
  canUsePhotoFallback: boolean;
}

export interface TrackerLoadProgress {
  phase: 'runtime' | 'model' | 'init-gpu' | 'init-cpu' | 'ready';
  percent: number;
  message: string;
}

export interface DebugRenderOptions {
  showAllMeshPoints: boolean;
  showKeyAnchors: boolean;
  showIrisGuides: boolean;
  showLabels: boolean;
  showFaceGuide: boolean;
}
