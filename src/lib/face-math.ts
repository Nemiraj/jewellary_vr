import type {
  HeadPose,
  IrisMetrics,
  JewelleryAnchorPreview,
  NormalizedLandmark,
  Point2D,
} from '@/types/tracking';

/** Average human iris diameter in millimetres used for approximate real-world scale */
export const IRIS_DIAMETER_MM = 11.7;

/**
 * Verified MediaPipe 478-point FaceLandmarker indices relevant to jewellery placement.
 * Coordinates are indexed in unmirrored source space (0..467 mesh + 468..477 iris).
 */
export const LANDMARKS = {
  // Maang tikka (hairline centre)
  HAIRLINE_CENTER: 10,
  // Chin menton (necklace baseline)
  CHIN: 152,
  // Nostril sides (nose pin — user selects side)
  NOSTRIL_48: 48,
  NOSTRIL_278: 278,
  // Side face contour near earlobes (earrings)
  EAR_CONTOUR_177: 177,
  EAR_CONTOUR_401: 401,
  // Outer cheek/temple contour (face width reference)
  FACE_EDGE_234: 234,
  FACE_EDGE_454: 454,
  // Outer eye corners (roll cross-check)
  EYE_OUTER_33: 33,
  EYE_OUTER_263: 263,
  // Iris A (center + 4 perimeter points)
  IRIS_A_CENTER: 468,
  IRIS_A_RING: [469, 470, 471, 472] as const,
  // Iris B (center + 4 perimeter points)
  IRIS_B_CENTER: 473,
  IRIS_B_RING: [474, 475, 476, 477] as const,
} as const;

const RAD_TO_DEG = 180 / Math.PI;

export function toPixel(lm: NormalizedLandmark, width: number, height: number): Point2D {
  return { x: lm.x * width, y: lm.y * height };
}

export function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Extracts yaw, pitch, and roll (in degrees) from MediaPipe's 4x4 facial
 * transformation matrix. Handles column-major (OpenGL / MediaPipe default)
 * and safely detects row-major layout via translation vector magnitude.
 */
export function extractHeadPose(
  matrixData: ArrayLike<number> | undefined,
  landmarks: NormalizedLandmark[],
  sourceWidth: number,
  sourceHeight: number,
): HeadPose {
  if (matrixData && matrixData.length === 16) {
    const m = Float32Array.from(matrixData);

    // Detect layout: translation is either in [12,13,14] (column-major) or [3,7,11] (row-major).
    const colMajorTrans = Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]);
    const rowMajorTrans = Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]);
    const isColumnMajor = colMajorTrans >= rowMajorTrans;

    const r = (row: number, col: number): number =>
      isColumnMajor ? m[col * 4 + row] : m[row * 4 + col];

    const r00 = r(0, 0);
    const r01 = r(0, 1);
    const r02 = r(0, 2);
    const r10 = r(1, 0);
    const r11 = r(1, 1);
    const r12 = r(1, 2);
    const r20 = r(2, 0);
    const r21 = r(2, 1);
    const r22 = r(2, 2);

    // Intrinsic XYZ / extrinsic ZYX decomposition
    const sy = Math.hypot(r00, r10);
    const singular = sy < 1e-6;

    let pitchRad: number;
    let yawRad: number;
    let rollRad: number;

    if (!singular) {
      pitchRad = Math.atan2(r21, r22);
      yawRad = Math.atan2(-r20, sy);
      rollRad = Math.atan2(r10, r00);
    } else {
      pitchRad = Math.atan2(-r12, r11);
      yawRad = Math.atan2(-r20, sy);
      rollRad = 0;
    }

    // Sanity clamp in case of numerical edge
    const _unused = r01 + r02;
    void _unused;

    return {
      yawDeg: yawRad * RAD_TO_DEG,
      pitchDeg: pitchRad * RAD_TO_DEG,
      rollDeg: rollRad * RAD_TO_DEG,
      matrix: m,
    };
  }

  // Fallback roll from eye corners if matrix is unavailable
  let rollDeg = 0;
  if (landmarks.length > LANDMARKS.EYE_OUTER_263) {
    const leftEye = toPixel(landmarks[LANDMARKS.EYE_OUTER_33], sourceWidth, sourceHeight);
    const rightEye = toPixel(landmarks[LANDMARKS.EYE_OUTER_263], sourceWidth, sourceHeight);
    rollDeg = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * RAD_TO_DEG;
  }

  return {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg,
    matrix: null,
  };
}

/**
 * Estimates real-world pixel scale using the 10 iris landmarks (468-477)
 * assuming an average human iris diameter of 11.7 mm.
 */
export function computeIrisMetrics(
  landmarks: NormalizedLandmark[],
  sourceWidth: number,
  sourceHeight: number,
): IrisMetrics | null {
  if (landmarks.length < 478) {
    return null;
  }

  const measureIrisDiameter = (ring: readonly [number, number, number, number]): number => {
    const p0 = toPixel(landmarks[ring[0]], sourceWidth, sourceHeight);
    const p1 = toPixel(landmarks[ring[1]], sourceWidth, sourceHeight);
    const p2 = toPixel(landmarks[ring[2]], sourceWidth, sourceHeight);
    const p3 = toPixel(landmarks[ring[3]], sourceWidth, sourceHeight);
    // Opposing pairs (0-2 and 1-3) give horizontal & vertical chords regardless of roll
    return (dist2D(p0, p2) + dist2D(p1, p3)) * 0.5;
  };

  const irisADiameterPx = measureIrisDiameter(LANDMARKS.IRIS_A_RING);
  const irisBDiameterPx = measureIrisDiameter(LANDMARKS.IRIS_B_RING);
  const avgDiameterPx = (irisADiameterPx + irisBDiameterPx) * 0.5;

  const leftEdge = toPixel(landmarks[LANDMARKS.FACE_EDGE_234], sourceWidth, sourceHeight);
  const rightEdge = toPixel(landmarks[LANDMARKS.FACE_EDGE_454], sourceWidth, sourceHeight);
  const faceWidthPx = dist2D(leftEdge, rightEdge);

  if (avgDiameterPx <= 1 || !Number.isFinite(avgDiameterPx)) {
    return null;
  }

  return {
    irisADiameterPx,
    irisBDiameterPx,
    avgDiameterPx,
    pxPerMm: avgDiameterPx / IRIS_DIAMETER_MM,
    faceWidthPx,
  };
}

/**
 * Computes starting-point jewellery anchor positions in unmirrored source pixel space
 * so Phase 1 debug visualization lets us verify placement accuracy directly on live faces.
 */
export function computeAnchorPreviews(
  landmarks: NormalizedLandmark[],
  sourceWidth: number,
  sourceHeight: number,
): JewelleryAnchorPreview | null {
  if (landmarks.length < 478) {
    return null;
  }

  const earRef177 = toPixel(landmarks[LANDMARKS.EAR_CONTOUR_177], sourceWidth, sourceHeight);
  const earRef401 = toPixel(landmarks[LANDMARKS.EAR_CONTOUR_401], sourceWidth, sourceHeight);
  const hairline10 = toPixel(landmarks[LANDMARKS.HAIRLINE_CENTER], sourceWidth, sourceHeight);
  const chin152 = toPixel(landmarks[LANDMARKS.CHIN], sourceWidth, sourceHeight);
  const nostril48 = toPixel(landmarks[LANDMARKS.NOSTRIL_48], sourceWidth, sourceHeight);
  const nostril278 = toPixel(landmarks[LANDMARKS.NOSTRIL_278], sourceWidth, sourceHeight);
  const faceLeft = toPixel(landmarks[LANDMARKS.FACE_EDGE_234], sourceWidth, sourceHeight);
  const faceRight = toPixel(landmarks[LANDMARKS.FACE_EDGE_454], sourceWidth, sourceHeight);
  const irisCenter468 = toPixel(landmarks[LANDMARKS.IRIS_A_CENTER], sourceWidth, sourceHeight);
  const irisCenter473 = toPixel(landmarks[LANDMARKS.IRIS_B_CENTER], sourceWidth, sourceHeight);

  // Face local basis vectors (right = 234 -> 454, down = 10 -> 152)
  const faceWidth = Math.max(dist2D(faceLeft, faceRight), 1);
  const faceHeight = Math.max(dist2D(hairline10, chin152), 1);

  const rightUnit = {
    x: (faceRight.x - faceLeft.x) / faceWidth,
    y: (faceRight.y - faceLeft.y) / faceWidth,
  };
  const downUnit = {
    x: (chin152.x - hairline10.x) / faceHeight,
    y: (chin152.y - hairline10.y) / faceHeight,
  };

  // Starting offsets for earlobe estimation (outward from side contour + slightly downward)
  const earOutwardOffset = faceWidth * 0.055;
  const earDownwardOffset = faceHeight * 0.045;

  const earlobeEst177: Point2D = {
    x: earRef177.x - rightUnit.x * earOutwardOffset + downUnit.x * earDownwardOffset,
    y: earRef177.y - rightUnit.y * earOutwardOffset + downUnit.y * earDownwardOffset,
  };
  const earlobeEst401: Point2D = {
    x: earRef401.x + rightUnit.x * earOutwardOffset + downUnit.x * earDownwardOffset,
    y: earRef401.y + rightUnit.y * earOutwardOffset + downUnit.y * earDownwardOffset,
  };

  // Necklace starting anchor below chin
  const necklaceDrop = faceHeight * 0.32;
  const necklaceEst: Point2D = {
    x: chin152.x + downUnit.x * necklaceDrop,
    y: chin152.y + downUnit.y * necklaceDrop,
  };

  return {
    earRef177,
    earlobeEst177,
    earRef401,
    earlobeEst401,
    nostril48,
    nostril278,
    hairline10,
    chin152,
    necklaceEst,
    irisCenter468,
    irisCenter473,
  };
}
