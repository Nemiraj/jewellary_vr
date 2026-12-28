import { LANDMARKS } from '@/lib/face-math';
import type { Point2D } from '@/types/tracking';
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
 * Phase 1 2D Canvas Renderer:
 * - Draws the live camera (mirrored) or uploaded photo (unmirrored)
 * - Projects unmirrored MediaPipe landmarks into viewport space
 * - Highlights key jewellery anchor points (177, 401, 48, 278, 10, 152, iris 468-477)
 *   and estimated earlobe/necklace vectors for real-world calibration & debugging
 */
export class DebugCanvasRenderer implements OverlayRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context');
    }
    this.ctx = ctx;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    // Cap DPR at 2 for smooth 24+ FPS on mid-range high-DPI Android phones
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

  render(input: RenderFrameInput): void {
    const { ctx, cssWidth, cssHeight } = this;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const { source, sourceWidth, sourceHeight, mirrorDisplay, fitMode, frame, debugOptions } = input;

    // 1. Clear studio backdrop
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    if (sourceWidth <= 0 || sourceHeight <= 0) return;

    const vp = computeViewportTransform(cssWidth, cssHeight, sourceWidth, sourceHeight, fitMode);

    // 2. Draw camera/photo frame (mirror ONLY the display when mirrorDisplay is true)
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

    // 3. Draw "Position your face" guide oval when no face is detected (or toggled on)
    if (!frame?.detected && debugOptions.showFaceGuide) {
      this.drawFacePositionGuide();
    }

    if (!frame || !frame.detected || frame.landmarks.length === 0) {
      return;
    }

    // 4. Subtle 478-point face mesh cloud
    if (debugOptions.showAllMeshPoints) {
      ctx.save();
      ctx.fillStyle = 'rgba(214, 184, 124, 0.42)';
      const r = Math.max(1.1, Math.min(2, vp.scale * 1.4));
      for (let i = 0; i < frame.landmarks.length; i++) {
        const lm = frame.landmarks[i];
        const p = projectNorm(lm.x, lm.y);
        ctx.fillRect(p.x - r * 0.5, p.y - r * 0.5, r, r);
      }
      ctx.restore();
    }

    // 5. Iris scale rings (468-477 -> 11.7 mm calibration)
    if (debugOptions.showIrisGuides && frame.iris && frame.landmarks.length >= 478) {
      this.drawIrisRing(
        projectNorm(frame.landmarks[LANDMARKS.IRIS_A_CENTER].x, frame.landmarks[LANDMARKS.IRIS_A_CENTER].y),
        (frame.iris.irisADiameterPx * 0.5) * vp.scale,
        debugOptions.showLabels ? '468' : null,
      );
      this.drawIrisRing(
        projectNorm(frame.landmarks[LANDMARKS.IRIS_B_CENTER].x, frame.landmarks[LANDMARKS.IRIS_B_CENTER].y),
        (frame.iris.irisBDiameterPx * 0.5) * vp.scale,
        debugOptions.showLabels ? '473' : null,
      );
    }

    // 6. Key jewellery landmarks & estimated drop anchors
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

      // Dashed offset vectors from face contour -> estimated earlobe & chin -> necklace
      this.drawDashedLink(p177, pEar177, 'rgba(245, 198, 92, 0.85)');
      this.drawDashedLink(p401, pEar401, 'rgba(245, 198, 92, 0.85)');
      this.drawDashedLink(p152, pNeck, 'rgba(125, 211, 252, 0.85)');

      // Raw landmark references
      this.drawLandmarkDot(p177, '#f59e0b', 4, debugOptions.showLabels ? '177 (Ear ref)' : null, -8, -8);
      this.drawLandmarkDot(p401, '#f59e0b', 4, debugOptions.showLabels ? '401 (Ear ref)' : null, 8, -8);

      // Estimated earlobe drop points
      this.drawAnchorCrosshair(pEar177, '#fde047', debugOptions.showLabels ? 'Lobe est' : null);
      this.drawAnchorCrosshair(pEar401, '#fde047', debugOptions.showLabels ? 'Lobe est' : null);

      // Nostril points (nose pin)
      this.drawLandmarkDot(p48, '#f472b6', 4.5, debugOptions.showLabels ? '48' : null, -18, 4);
      this.drawLandmarkDot(p278, '#f472b6', 4.5, debugOptions.showLabels ? '278' : null, 10, 4);

      // Hairline centre (maang tikka)
      this.drawLandmarkDot(p10, '#c084fc', 5, debugOptions.showLabels ? '10 (Tikka)' : null, 8, -10);

      // Chin & necklace estimate
      this.drawLandmarkDot(p152, '#38bdf8', 4.5, debugOptions.showLabels ? '152 (Chin)' : null, 8, 4);
      this.drawAnchorCrosshair(pNeck, '#7dd3fc', debugOptions.showLabels ? 'Necklace est' : null);
    }
  }

  private drawFacePositionGuide(): void {
    const { ctx, cssWidth, cssHeight } = this;
    const cx = cssWidth * 0.5;
    const cy = cssHeight * 0.46;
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

    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(center.x, center.y, 2, 0, Math.PI * 2);
    ctx.fill();

    if (label) {
      this.drawBadge(center.x + radius + 5, center.y - 4, label, '#34d399');
    }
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

    if (label) {
      this.drawBadge(pt.x + labelDx, pt.y + labelDy, label, color);
    }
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

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
    ctx.stroke();

    if (label) {
      this.drawBadge(pt.x + 8, pt.y + 12, label, color);
    }
    ctx.restore();
  }

  private drawBadge(x: number, y: number, text: string, accentColor: string): void {
    const { ctx } = this;
    ctx.save();
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const paddingX = 4;
    const textWidth = ctx.measureText(text).width;
    const boxW = textWidth + paddingX * 2;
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

  resetSmoothing(): void {
    // Debug renderer has no stateful smoothing filters
  }

  dispose(): void {
    this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
  }
}
