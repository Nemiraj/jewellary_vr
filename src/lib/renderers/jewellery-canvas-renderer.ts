import { getCachedImage } from '@/lib/asset-cache';
import { dist2D, LANDMARKS, toPixel } from '@/lib/face-math';
import { OneEuroFilter, OneEuroFilter2D } from '@/lib/smoothing';
import type { CategoryAdjustment, JewelleryProduct } from '@/types/product';
import type { DebugRenderOptions, FaceTrackFrame, Point2D } from '@/types/tracking';
import type { OverlayRenderer, RenderFrameInput, ViewportFitMode } from './types';

interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  drawWidth: number;
  drawHeight: number;
}

function computeViewportTransform(
  canvasWidth: number,
  canvasHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  fitMode: ViewportFitMode,
): ViewportTransform {
  const scaleX = canvasWidth / Math.max(sourceWidth, 1);
  const scaleY = canvasHeight / Math.max(sourceHeight, 1);
  const scale = fitMode === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const offsetX = (canvasWidth - drawWidth) * 0.5;
  const offsetY = (canvasHeight - drawHeight) * 0.5;
  return { scale, offsetX, offsetY, drawWidth, drawHeight };
}

/**
 * Decoupled 2D Canvas Jewellery Renderer:
 * - Mirrors ONLY the live camera display (tracking runs unmirrored)
 * - Renders jewellery overlays with iris-based mm sizing, One-Euro smoothing,
 *   soft realistic drop shadows, head tilt/yaw response, and manual drag/resize
 * - Optionally renders Phase 1 debug landmarks & anchors on top when Debug is ON
 */
export class JewelleryCanvasRenderer implements OverlayRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;

  // One-Euro filters for jitter-free, low-lag live necklace tracking
  private neckPosFilter = new OneEuroFilter2D(1.3, 0.012, 1.0);
  private pxPerMmFilter = new OneEuroFilter(0.9, 0.005, 1.0);
  private faceWidthFilter = new OneEuroFilter(1.1, 0.008, 1.0);
  private faceHeightFilter = new OneEuroFilter(1.1, 0.008, 1.0);
  private rollFilter = new OneEuroFilter(1.4, 0.01, 1.0);
  private yawFilter = new OneEuroFilter(1.4, 0.01, 1.0);
  private wasDetected = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context');
    }
    this.ctx = ctx;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const clampedDpr = Math.min(Math.max(dpr, 1), 2);
    const width = Math.max(1, Math.round(cssWidth));
    const height = Math.max(1, Math.round(cssHeight));

    if (this.cssWidth === width && this.cssHeight === height && this.dpr === clampedDpr) {
      return;
    }

    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = clampedDpr;

    this.canvas.width = Math.round(width * clampedDpr);
    this.canvas.height = Math.round(height * clampedDpr);
    this.ctx.setTransform(clampedDpr, 0, 0, clampedDpr, 0, 0);
  }

  resetSmoothing(): void {
    this.neckPosFilter.reset();
    this.pxPerMmFilter.reset();
    this.faceWidthFilter.reset();
    this.faceHeightFilter.reset();
    this.rollFilter.reset();
    this.yawFilter.reset();
    this.wasDetected = false;
  }

  render(input: RenderFrameInput): void {
    const { ctx, cssWidth, cssHeight } = this;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const {
      source,
      sourceWidth,
      sourceHeight,
      mirrorDisplay,
      fitMode,
      frame,
      product,
      adjustment,
      showDebugOverlay,
      debugOptions,
    } = input;

    // 1. Studio backdrop
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    if (sourceWidth <= 0 || sourceHeight <= 0) return;

    const vp = computeViewportTransform(cssWidth, cssHeight, sourceWidth, sourceHeight, fitMode);

    // 2. Draw video/photo (mirror ONLY the display when mirrorDisplay is true)
    ctx.save();
    if (mirrorDisplay) {
      ctx.translate(vp.offsetX + vp.drawWidth, vp.offsetY);
      ctx.scale(-1, 1);
      ctx.drawImage(source, 0, 0, vp.drawWidth, vp.drawHeight);
    } else {
      ctx.drawImage(source, vp.offsetX, vp.offsetY, vp.drawWidth, vp.drawHeight);
    }
    ctx.restore();

    const project = (pt: Point2D): Point2D => ({
      x: vp.offsetX + (mirrorDisplay ? sourceWidth - pt.x : pt.x) * vp.scale,
      y: vp.offsetY + pt.y * vp.scale,
    });

    const projectNorm = (nx: number, ny: number): Point2D =>
      project({ x: nx * sourceWidth, y: ny * sourceHeight });

    // 3. No-face guide oval
    if (!frame?.detected) {
      if (this.wasDetected) {
        this.resetSmoothing();
      }
      if (debugOptions.showFaceGuide) {
        this.drawFacePositionGuide();
      }
      return;
    }

    this.wasDetected = true;

    // 4. Render active jewellery item
    if (product && frame.landmarks.length >= 478) {
      if (product.category === 'necklace') {
        this.drawNecklace(frame, product, adjustment, vp, mirrorDisplay, project);
      }
    }

    // 5. Optional Phase 1 debug landmarks overlay
    if (showDebugOverlay) {
      this.drawDebugOverlay(frame, vp, debugOptions, project, projectNorm);
    }
  }

  private drawNecklace(
    frame: FaceTrackFrame,
    product: JewelleryProduct,
    adjustment: CategoryAdjustment,
    vp: ViewportTransform,
    mirrorDisplay: boolean,
    project: (pt: Point2D) => Point2D,
  ): void {
    const img = getCachedImage(product.images.main);
    if (!img) return;

    const { sourceWidth, sourceHeight, landmarks, timestampMs, mode } = frame;
    const hairline = toPixel(landmarks[LANDMARKS.HAIRLINE_CENTER], sourceWidth, sourceHeight);
    const chin = toPixel(landmarks[LANDMARKS.CHIN], sourceWidth, sourceHeight);
    const faceLeft = toPixel(landmarks[LANDMARKS.FACE_EDGE_234], sourceWidth, sourceHeight);
    const faceRight = toPixel(landmarks[LANDMARKS.FACE_EDGE_454], sourceWidth, sourceHeight);

    const rawFaceWidth = Math.max(dist2D(faceLeft, faceRight), 1);
    const rawFaceHeight = Math.max(dist2D(hairline, chin), 1);

    // Estimate real-world px/mm from iris (11.7 mm), blended with face-width stability
    // (average adult cheek-to-cheek width ~140 mm) so blinking never makes the necklace pulse.
    const faceWidthPxPerMm = rawFaceWidth / 140;
    const rawPxPerMm =
      frame.iris && frame.iris.pxPerMm > 0.2
        ? frame.iris.pxPerMm * 0.65 + faceWidthPxPerMm * 0.35
        : faceWidthPxPerMm;

    // Face downward unit vector in unmirrored source space
    const downX = (chin.x - hairline.x) / rawFaceHeight;
    const downY = (chin.y - hairline.y) / rawFaceHeight;

    const dropFactor = product.necklaceDropFactor ?? 0.32;
    const rawAnchorSrc: Point2D = {
      x: chin.x + downX * rawFaceHeight * dropFactor,
      y: chin.y + downY * rawFaceHeight * dropFactor,
    };

    const rawCanvasAnchor = project(rawAnchorSrc);
    const rawFaceWidthCanvas = rawFaceWidth * vp.scale;
    const rawFaceHeightCanvas = rawFaceHeight * vp.scale;
    const rawPxPerMmCanvas = rawPxPerMm * vp.scale;

    // Flip roll sign when display is mirrored so tilt matches visual mirror direction
    const visualRollDeg = mirrorDisplay ? -frame.headPose.rollDeg : frame.headPose.rollDeg;
    const rawYawDeg = frame.headPose.yawDeg;

    let anchorX = rawCanvasAnchor.x;
    let anchorY = rawCanvasAnchor.y;
    let pxPerMmCanvas = rawPxPerMmCanvas;
    let faceWidthCanvas = rawFaceWidthCanvas;
    let faceHeightCanvas = rawFaceHeightCanvas;
    let rollDeg = visualRollDeg;
    let yawDeg = rawYawDeg;

    if (mode === 'VIDEO') {
      const smoothedPos = this.neckPosFilter.filter(anchorX, anchorY, timestampMs);
      anchorX = smoothedPos.x;
      anchorY = smoothedPos.y;
      pxPerMmCanvas = this.pxPerMmFilter.filter(rawPxPerMmCanvas, timestampMs);
      faceWidthCanvas = this.faceWidthFilter.filter(rawFaceWidthCanvas, timestampMs);
      faceHeightCanvas = this.faceHeightFilter.filter(rawFaceHeightCanvas, timestampMs);
      rollDeg = this.rollFilter.filter(visualRollDeg, timestampMs);
      yawDeg = this.yawFilter.filter(rawYawDeg, timestampMs);
    }

    // Apply user's manual drag & resize adjustments (in display-space face units)
    const finalX = anchorX + adjustment.offsetX * faceWidthCanvas;
    const finalY = anchorY + adjustment.offsetY * faceHeightCanvas;

    const drawWidth = product.width_mm * pxPerMmCanvas * adjustment.scale;
    const imgAspect = img.naturalHeight / Math.max(img.naturalWidth, 1);
    const drawHeight = drawWidth * imgAspect;

    // Necklaces rest on the neck/collarbone, so they follow head roll subtly (45%)
    const tiltRad = ((rollDeg * 0.45) * Math.PI) / 180;
    // Gentle horizontal foreshortening as the head turns sideways
    const yawRad = (Math.min(Math.abs(yawDeg), 55) * Math.PI) / 180;
    const yawScaleX = Math.max(0.76, Math.cos(yawRad * 0.55));

    const { ctx } = this;
    ctx.save();
    ctx.translate(finalX, finalY);
    ctx.rotate(tiltRad);
    ctx.scale(yawScaleX, 1);

    // Soft realistic skin shadow beneath the necklace
    ctx.shadowColor = 'rgba(15, 8, 2, 0.44)';
    ctx.shadowBlur = Math.max(6, drawWidth * 0.032);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(3, drawWidth * 0.018);

    const imgX = -product.anchor.x * drawWidth;
    const imgY = -product.anchor.y * drawHeight;
    ctx.drawImage(img, imgX, imgY, drawWidth, drawHeight);
    ctx.restore();
  }

  private drawDebugOverlay(
    frame: FaceTrackFrame,
    vp: ViewportTransform,
    debugOptions: DebugRenderOptions,
    project: (pt: Point2D) => Point2D,
    projectNorm: (nx: number, ny: number) => Point2D,
  ): void {
    const { ctx } = this;

    if (debugOptions.showAllMeshPoints) {
      ctx.save();
      ctx.fillStyle = 'rgba(214, 184, 124, 0.38)';
      const r = Math.max(1.1, Math.min(2, vp.scale * 1.4));
      for (let i = 0; i < frame.landmarks.length; i++) {
        const lm = frame.landmarks[i];
        const p = projectNorm(lm.x, lm.y);
        ctx.fillRect(p.x - r * 0.5, p.y - r * 0.5, r, r);
      }
      ctx.restore();
    }

    if (debugOptions.showIrisGuides && frame.iris && frame.landmarks.length >= 478) {
      this.drawIrisRing(
        projectNorm(frame.landmarks[LANDMARKS.IRIS_A_CENTER].x, frame.landmarks[LANDMARKS.IRIS_A_CENTER].y),
        frame.iris.irisADiameterPx * 0.5 * vp.scale,
        debugOptions.showLabels ? '468' : null,
      );
      this.drawIrisRing(
        projectNorm(frame.landmarks[LANDMARKS.IRIS_B_CENTER].x, frame.landmarks[LANDMARKS.IRIS_B_CENTER].y),
        frame.iris.irisBDiameterPx * 0.5 * vp.scale,
        debugOptions.showLabels ? '473' : null,
      );
    }

    if (debugOptions.showKeyAnchors && frame.anchors) {
      const a = frame.anchors;
      const p177 = project(a.earRef177);
      const pEar177 = project(a.earlobeEst177);
      const p401 = project(a.earRef401);
      const pEar401 = project(a.earlobeEst401);
      const p48 = project(a.nostril48);
      const p278 = project(a.nostril278);
      const p10 = project(a.hairline10);
      const p152 = project(a.chin152);
      const pNeck = project(a.necklaceEst);

      this.drawDashedLink(p177, pEar177, 'rgba(245, 198, 92, 0.85)');
      this.drawDashedLink(p401, pEar401, 'rgba(245, 198, 92, 0.85)');
      this.drawDashedLink(p152, pNeck, 'rgba(125, 211, 252, 0.85)');

      this.drawLandmarkDot(p177, '#f59e0b', 4, debugOptions.showLabels ? '177' : null, -8, -8);
      this.drawLandmarkDot(p401, '#f59e0b', 4, debugOptions.showLabels ? '401' : null, 8, -8);
      this.drawAnchorCrosshair(pEar177, '#fde047', debugOptions.showLabels ? 'Lobe' : null);
      this.drawAnchorCrosshair(pEar401, '#fde047', debugOptions.showLabels ? 'Lobe' : null);
      this.drawLandmarkDot(p48, '#f472b6', 4, debugOptions.showLabels ? '48' : null, -18, 4);
      this.drawLandmarkDot(p278, '#f472b6', 4, debugOptions.showLabels ? '278' : null, 10, 4);
      this.drawLandmarkDot(p10, '#c084fc', 4.5, debugOptions.showLabels ? '10' : null, 8, -10);
      this.drawLandmarkDot(p152, '#38bdf8', 4.5, debugOptions.showLabels ? '152' : null, 8, 4);
      this.drawAnchorCrosshair(pNeck, '#7dd3fc', debugOptions.showLabels ? 'Neck' : null);
    }
  }

  private drawFacePositionGuide(): void {
    const { ctx, cssWidth, cssHeight } = this;
    const cx = cssWidth * 0.5;
    const cy = cssHeight * 0.44;
    const rx = Math.min(cssWidth * 0.34, 155);
    const ry = rx * 1.32;

    ctx.save();
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.72)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawIrisRing(center: Point2D, radius: number, label: string | null): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(center.x, center.y, Math.max(radius, 2), 0, Math.PI * 2);
    ctx.stroke();
    if (label) this.drawBadge(center.x + radius + 5, center.y - 4, label, '#34d399');
    ctx.restore();
  }

  private drawDashedLink(from: Point2D, to: Point2D, color: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  }

  private drawLandmarkDot(
    pt: Point2D,
    color: string,
    radius: number,
    label: string | null,
    labelDx: number,
    labelDy: number,
  ): void {
    const { ctx } = this;
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (label) this.drawBadge(pt.x + labelDx, pt.y + labelDy, label, color);
    ctx.restore();
  }

  private drawAnchorCrosshair(pt: Point2D, color: string, label: string | null): void {
    const { ctx } = this;
    const arm = 6;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(pt.x - arm, pt.y);
    ctx.lineTo(pt.x + arm, pt.y);
    ctx.moveTo(pt.x, pt.y - arm);
    ctx.lineTo(pt.x, pt.y + arm);
    ctx.stroke();
    if (label) this.drawBadge(pt.x + 8, pt.y + 12, label, color);
    ctx.restore();
  }

  private drawBadge(x: number, y: number, text: string, accentColor: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const paddingX = 4;
    const boxW = ctx.measureText(text).width + paddingX * 2;
    const boxH = 15;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.roundRect(x, y - boxH + 3, boxW, boxH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(text, x + paddingX, y);
    ctx.restore();
  }

  dispose(): void {
    this.resetSmoothing();
    this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
  }
}
