export type JewelleryCategory = 'earrings' | 'nose_pin' | 'maang_tikka' | 'necklace';

export interface ProductAnchor {
  /** Normalized horizontal anchor inside the asset image (0 = left, 0.5 = centre, 1 = right) */
  x: number;
  /** Normalized vertical anchor inside the asset image (0 = top, 1 = bottom) */
  y: number;
}

export interface ProductImages {
  /** Primary image for single-piece items (necklace, nose pin, maang tikka) */
  main?: string;
  /** Left & right images for paired items (earrings) */
  left?: string;
  right?: string;
  /** Thumbnail shown in product strip / catalogue */
  thumbnail: string;
}

export interface JewelleryProduct {
  id: string;
  name: string;
  category: JewelleryCategory;
  images: ProductImages;
  width_mm: number;
  height_mm: number;
  anchor: ProductAnchor;
  price: number;
  currency: string;
  productUrl: string;
  /** Optional vertical drop multiplier relative to face height (for necklaces: choker vs long haar) */
  necklaceDropFactor?: number;
}

export interface CategoryAdjustment {
  /** Offset in normalized face-width units (positive = right in display space) */
  offsetX: number;
  /** Offset in normalized face-height units (positive = down) */
  offsetY: number;
  /** User scale multiplier (1.0 = calibrated real-size estimate) */
  scale: number;
}

export type CategoryAdjustmentsMap = Record<JewelleryCategory, CategoryAdjustment>;

export const DEFAULT_CATEGORY_ADJUSTMENTS: CategoryAdjustmentsMap = {
  earrings: { offsetX: 0, offsetY: 0, scale: 1 },
  nose_pin: { offsetX: 0, offsetY: 0, scale: 1 },
  maang_tikka: { offsetX: 0, offsetY: 0, scale: 1 },
  necklace: { offsetX: 0, offsetY: 0, scale: 1 },
};
