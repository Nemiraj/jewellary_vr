import type { TryOnError } from '@/types/tracking';

export interface EnvironmentSupport {
  isSecureContext: boolean;
  hasWebAssembly: boolean;
  hasCanvas2D: boolean;
  hasCameraApi: boolean;
  isSupportedForTryOn: boolean;
  blockingError: TryOnError | null;
  cameraBlockingError: TryOnError | null;
}

export function checkEnvironmentSupport(): EnvironmentSupport {
  if (typeof window === 'undefined') {
    return {
      isSecureContext: true,
      hasWebAssembly: true,
      hasCanvas2D: true,
      hasCameraApi: true,
      isSupportedForTryOn: true,
      blockingError: null,
      cameraBlockingError: null,
    };
  }

  const isLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '[::1]';

  const isSecureContext = Boolean(window.isSecureContext || isLocalhost);
  const hasWebAssembly = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';

  let hasCanvas2D = false;
  try {
    const testCanvas = document.createElement('canvas');
    hasCanvas2D = Boolean(testCanvas.getContext && testCanvas.getContext('2d'));
  } catch {
    hasCanvas2D = false;
  }

  const hasCameraApi = Boolean(
    typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
  );

  if (!isSecureContext) {
    const err: TryOnError = {
      code: 'INSECURE_CONTEXT',
      title: 'HTTPS connection required',
      message:
        'Virtual Try-On requires a secure HTTPS connection to protect your privacy and access your camera. Please open this page over https://.',
      canUsePhotoFallback: false,
    };
    return {
      isSecureContext,
      hasWebAssembly,
      hasCanvas2D,
      hasCameraApi,
      isSupportedForTryOn: false,
      blockingError: err,
      cameraBlockingError: err,
    };
  }

  if (!hasWebAssembly || !hasCanvas2D || typeof requestAnimationFrame !== 'function') {
    const err: TryOnError = {
      code: 'UNSUPPORTED_BROWSER',
      title: 'Browser not supported',
      message:
        'Your current browser does not support WebAssembly or Canvas rendering required for on-device face tracking. Please update Chrome, Safari, or Edge.',
      canUsePhotoFallback: false,
    };
    return {
      isSecureContext,
      hasWebAssembly,
      hasCanvas2D,
      hasCameraApi,
      isSupportedForTryOn: false,
      blockingError: err,
      cameraBlockingError: err,
    };
  }

  let cameraBlockingError: TryOnError | null = null;
  if (!hasCameraApi) {
    cameraBlockingError = {
      code: 'UNSUPPORTED_BROWSER',
      title: 'Live camera unavailable',
      message:
        'This browser does not expose camera access. You can still upload a clear front-facing photo to try on jewellery.',
      canUsePhotoFallback: true,
    };
  }

  return {
    isSecureContext,
    hasWebAssembly,
    hasCanvas2D,
    hasCameraApi,
    isSupportedForTryOn: true,
    blockingError: null,
    cameraBlockingError,
  };
}
