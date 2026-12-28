const MAX_PHOTO_EDGE_PX = 1600;

export interface LoadedPhoto {
  source: HTMLCanvasElement;
  width: number;
  height: number;
}

/**
 * Decodes a user-selected image file locally in the browser and caps its
 * longest edge to 1600px so MediaPipe GPU/CPU inference stays fast and never
 * exceeds mobile WebGL texture limits. Never uploads the file anywhere.
 */
export async function loadLocalPhoto(file: File): Promise<LoadedPhoto> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image file.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (natW <= 0 || natH <= 0) {
      throw new Error('Selected image has invalid dimensions.');
    }

    const scale = Math.min(1, MAX_PHOTO_EDGE_PX / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }
    ctx.drawImage(img, 0, 0, width, height);

    return { source: canvas, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
