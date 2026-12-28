const imageCache = new Map<string, HTMLImageElement>();
const inflightLoads = new Map<string, Promise<HTMLImageElement>>();

export function getCachedImage(url: string | undefined): HTMLImageElement | null {
  if (!url) return null;
  const img = imageCache.get(url);
  if (img && img.complete && img.naturalWidth > 0) {
    return img;
  }
  return null;
}

export function preloadImage(url: string): Promise<HTMLImageElement> {
  const existing = getCachedImage(url);
  if (existing) {
    return Promise.resolve(existing);
  }

  const inflight = inflightLoads.get(url);
  if (inflight) {
    return inflight;
  }

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      imageCache.set(url, img);
      inflightLoads.delete(url);
      resolve(img);
    };
    img.onerror = () => {
      inflightLoads.delete(url);
      reject(new Error(`Failed to load jewellery image: ${url}`));
    };
    img.src = url;
  });

  inflightLoads.set(url, promise);
  return promise;
}
