import {
  DEFAULT_CATEGORY_ADJUSTMENTS,
  type CategoryAdjustment,
  type CategoryAdjustmentsMap,
  type JewelleryCategory,
} from '@/types/product';

const STORAGE_KEY = 'aurelia_tryon_adjustments_v1';

export function clampAdjustment(adj: CategoryAdjustment): CategoryAdjustment {
  return {
    offsetX: Math.max(-0.8, Math.min(0.8, adj.offsetX)),
    offsetY: Math.max(-0.8, Math.min(1.0, adj.offsetY)),
    scale: Math.max(0.6, Math.min(1.6, adj.scale)),
  };
}

export function loadCategoryAdjustments(): CategoryAdjustmentsMap {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_CATEGORY_ADJUSTMENTS };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CATEGORY_ADJUSTMENTS };
    const parsed = JSON.parse(raw) as Partial<CategoryAdjustmentsMap>;
    const categories: JewelleryCategory[] = ['earrings', 'nose_pin', 'maang_tikka', 'necklace'];
    const result = { ...DEFAULT_CATEGORY_ADJUSTMENTS };

    for (const cat of categories) {
      const saved = parsed[cat];
      if (
        saved &&
        typeof saved.offsetX === 'number' &&
        typeof saved.offsetY === 'number' &&
        typeof saved.scale === 'number'
      ) {
        result[cat] = clampAdjustment(saved);
      }
    }
    return result;
  } catch {
    return { ...DEFAULT_CATEGORY_ADJUSTMENTS };
  }
}

export function saveCategoryAdjustments(map: CategoryAdjustmentsMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}
