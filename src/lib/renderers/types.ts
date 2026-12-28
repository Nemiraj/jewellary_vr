import type { CategoryAdjustment, JewelleryProduct } from '@/types/product';
import type { DebugRenderOptions, FaceTrackFrame } from '@/types/tracking';

export type ViewportFitMode = 'cover' | 'contain';

export interface RenderFrameInput {
  /** Raw unmirrored video or image source */
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
  sourceWidth: number;
  sourceHeight: number;
  /** Mirror only the display output; tracking always runs on unmirrored input */
  mirrorDisplay: boolean;
  fitMode: ViewportFitMode;
  frame: FaceTrackFrame | null;
  /** Active jewellery product being tried on (null = debug-only view) */
  product: JewelleryProduct | null;
  /** User fine-tune offset & scale for the active product's category */
  adjustment: CategoryAdjustment;
  /** Whether to draw Phase 1 landmark/anchor debug overlays on top */
  showDebugOverlay: boolean;
  debugOptions: DebugRenderOptions;
}

/**
 * Decoupled renderer contract.
 * Currently implemented by JewelleryCanvasRenderer (2D canvas + optional debug layer).
 * Future versions can swap in a Three.js 3D WebGL renderer implementing this
 * exact interface without changing FaceTracker or camera code.
 */
export interface OverlayRenderer {
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  render(input: RenderFrameInput): void;
  resetSmoothing(): void;
  dispose(): void;
}
