'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clampAdjustment,
  loadCategoryAdjustments,
  saveCategoryAdjustments,
} from '@/lib/adjustments';
import { preloadImage } from '@/lib/asset-cache';
import { CameraController } from '@/lib/camera';
import { checkEnvironmentSupport } from '@/lib/env';
import { FaceTracker } from '@/lib/face-tracker';
import { loadLocalPhoto, type LoadedPhoto } from '@/lib/photo';
import {
  DEFAULT_CATEGORY_ADJUSTMENTS,
  type CategoryAdjustmentsMap,
  type JewelleryProduct,
} from '@/types/product';
import type {
  DebugRenderOptions,
  FaceTrackFrame,
  TrackerLoadProgress,
  TryOnError,
} from '@/types/tracking';
import { DebugHud } from './DebugHud';
import { TryOnStage } from './TryOnStage';

interface TryOnModalProps {
  isOpen: boolean;
  productName?: string;
  initialProductId?: string;
  autoStartCamera?: boolean;
  standalone?: boolean;
  onClose?: () => void;
}

type ModalStage =
  | 'consent'
  | 'loading'
  | 'live'
  | 'paused-hidden'
  | 'photo'
  | 'error';

const DEFAULT_DEBUG_OPTIONS: DebugRenderOptions = {
  showAllMeshPoints: true,
  showKeyAnchors: true,
  showIrisGuides: true,
  showLabels: true,
  showFaceGuide: true,
};

function formatPrice(price: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(price);
  } catch {
    return `${currency} ${price}`;
  }
}

export function TryOnModal({
  isOpen,
  productName = 'Virtual Try-On',
  initialProductId,
  autoStartCamera = false,
  standalone = false,
  onClose,
}: TryOnModalProps) {
  const [stage, setStage] = useState<ModalStage>(autoStartCamera ? 'loading' : 'consent');
  const [progress, setProgress] = useState<TrackerLoadProgress>({
    phase: 'runtime',
    percent: 0,
    message: 'Preparing virtual try-on…',
  });
  const [error, setError] = useState<TryOnError | null>(null);
  const [showDebugHud, setShowDebugHud] = useState(false);
  const [showAdjustBar, setShowAdjustBar] = useState(false);
  const [debugOptions, setDebugOptions] = useState<DebugRenderOptions>(DEFAULT_DEBUG_OPTIONS);

  const [products, setProducts] = useState<JewelleryProduct[]>([]);
  const [activeProductId, setActiveProductId] = useState<string | null>(initialProductId ?? null);
  const [assetVersion, setAssetVersion] = useState(0);
  const [adjustments, setAdjustments] = useState<CategoryAdjustmentsMap>(
    DEFAULT_CATEGORY_ADJUSTMENTS,
  );

  const [fps, setFps] = useState(0);
  const [latestFrame, setLatestFrame] = useState<FaceTrackFrame | null>(null);

  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [photoFrame, setPhotoFrame] = useState<FaceTrackFrame | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<CameraController | null>(null);
  const trackerRef = useRef<FaceTracker | null>(null);

  const activeProduct =
    products.find((p) => p.id === activeProductId) ?? products[0] ?? null;

  const activeCategory = activeProduct?.category ?? 'necklace';
  const activeAdjustment = adjustments[activeCategory];

  // Load saved per-category fine-tune adjustments on client mount
  useEffect(() => {
    setAdjustments(loadCategoryAdjustments());
  }, []);

  // Load product catalogue from public/data/products.json and preload images
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    fetch('/data/products.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<JewelleryProduct[]>;
      })
      .then((items) => {
        if (cancelled) return;
        setProducts(items);
        setActiveProductId((prev) => prev ?? initialProductId ?? items[0]?.id ?? null);

        // Preload product overlays in background for instant camera-free switching
        for (const item of items) {
          const urls = [item.images.main, item.images.left, item.images.right].filter(
            (u): u is string => Boolean(u),
          );
          for (const url of urls) {
            void preloadImage(url)
              .then(() => {
                if (!cancelled) setAssetVersion((v) => v + 1);
              })
              .catch(() => {
                // Individual asset failure is non-fatal
              });
          }
        }
      })
      .catch((err) => {
        console.warn('[TryOnModal] Failed to load products.json:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialProductId]);

  const getCamera = useCallback(() => {
    if (!cameraRef.current) {
      cameraRef.current = new CameraController();
    }
    return cameraRef.current;
  }, []);

  const getTracker = useCallback(() => {
    if (!trackerRef.current) {
      trackerRef.current = new FaceTracker();
    }
    return trackerRef.current;
  }, []);

  const stopCameraOnly = useCallback(() => {
    cameraRef.current?.stop();
  }, []);

  const handleClose = useCallback(() => {
    stopCameraOnly();
    setPhoto(null);
    setPhotoFrame(null);
    setLatestFrame(null);
    setError(null);
    setStage(autoStartCamera ? 'loading' : 'consent');
    onClose?.();
  }, [autoStartCamera, onClose, stopCameraOnly]);

  // Update per-category adjustment & persist to localStorage
  const updateActiveAdjustment = useCallback(
    (updater: (prev: CategoryAdjustmentsMap[typeof activeCategory]) => CategoryAdjustmentsMap[typeof activeCategory]) => {
      setAdjustments((prevMap) => {
        const nextForCat = clampAdjustment(updater(prevMap[activeCategory]));
        const nextMap = { ...prevMap, [activeCategory]: nextForCat };
        saveCategoryAdjustments(nextMap);
        return nextMap;
      });
    },
    [activeCategory],
  );

  const handleDragOffset = useCallback(
    (dxFaceUnits: number, dyFaceUnits: number) => {
      updateActiveAdjustment((prev) => ({
        ...prev,
        offsetX: prev.offsetX + dxFaceUnits,
        offsetY: prev.offsetY + dyFaceUnits,
      }));
    },
    [updateActiveAdjustment],
  );

  const handleResetAdjustment = useCallback(() => {
    updateActiveAdjustment(() => ({ ...DEFAULT_CATEGORY_ADJUSTMENTS[activeCategory] }));
  }, [activeCategory, updateActiveAdjustment]);

  // Lock page scroll while modal is open & support Escape to close (when not standalone)
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !standalone) handleClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, standalone, handleClose]);

  // Stop camera immediately when tab is hidden or page is backgrounded
  useEffect(() => {
    if (!isOpen) return;

    const handleVisibility = () => {
      if (document.hidden && cameraRef.current?.isActive()) {
        stopCameraOnly();
        setStage('paused-hidden');
      }
    };

    const handlePageHide = () => {
      stopCameraOnly();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [isOpen, stopCameraOnly]);

  // Dispose hardware & WASM resources on unmount
  useEffect(() => {
    return () => {
      cameraRef.current?.stop();
      trackerRef.current?.dispose();
      trackerRef.current = null;
    };
  }, []);

  const startLiveCamera = useCallback(async () => {
    const support = checkEnvironmentSupport();
    if (support.blockingError) {
      setError(support.blockingError);
      setStage('error');
      return;
    }
    if (support.cameraBlockingError) {
      setError(support.cameraBlockingError);
      setStage('error');
      return;
    }

    setError(null);
    setStage('loading');
    setProgress({ phase: 'runtime', percent: 4, message: 'Requesting camera access…' });

    try {
      const videoEl = videoRef.current;
      if (!videoEl) {
        throw new Error('Video element unavailable');
      }

      const camera = getCamera();
      const tracker = getTracker();
      let cameraGranted = false;

      const cameraPromise = camera.start(videoEl).then(() => {
        cameraGranted = true;
      });

      const trackerPromise = tracker.init('VIDEO', (p) => {
        if (p.phase === 'ready' && !cameraGranted) {
          setProgress({
            phase: 'ready',
            percent: 98,
            message: 'Waiting for camera permission — tap "Allow" in your browser prompt…',
          });
        } else {
          setProgress(p);
        }
      });

      await Promise.all([cameraPromise, trackerPromise]);
      await tracker.setRunningMode('VIDEO');
      setLatestFrame(null);
      setStage('live');
    } catch (err) {
      stopCameraOnly();
      if (err instanceof Error && err.message === 'CAMERA_START_CANCELLED') {
        return;
      }
      if (err && typeof err === 'object' && 'code' in err && 'title' in err) {
        setError(err as TryOnError);
      } else {
        setError({
          code: 'UNKNOWN',
          title: 'Unable to start live try-on',
          message:
            err instanceof Error ? err.message : 'Something went wrong while starting camera.',
          canUsePhotoFallback: true,
        });
      }
      setStage('error');
    }
  }, [getCamera, getTracker, stopCameraOnly]);

  // Check HTTPS & browser capabilities when opened; immediately request camera if autoStartCamera is enabled
  useEffect(() => {
    if (!isOpen) return;
    const support = checkEnvironmentSupport();
    if (support.blockingError) {
      setError(support.blockingError);
      setStage('error');
      return;
    }
    if (autoStartCamera) {
      void startLiveCamera();
    } else {
      setError(null);
      setStage('consent');
    }
  }, [isOpen, autoStartCamera, startLiveCamera]);

  const triggerPhotoPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handlePhotoSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      const support = checkEnvironmentSupport();
      if (support.blockingError) {
        setError(support.blockingError);
        setStage('error');
        return;
      }

      stopCameraOnly();
      setError(null);
      setStage('loading');
      setProgress({ phase: 'runtime', percent: 6, message: 'Loading face tracker for photo…' });

      try {
        const tracker = getTracker();
        const [loaded] = await Promise.all([
          loadLocalPhoto(file),
          tracker.init('IMAGE', (p) => setProgress(p)),
        ]);
        await tracker.setRunningMode('IMAGE');

        const frame = tracker.detectPhoto(loaded.source, loaded.width, loaded.height);
        setPhoto(loaded);
        setPhotoFrame(frame);
        setLatestFrame(frame);
        setStage('photo');
      } catch (err) {
        if (err && typeof err === 'object' && 'code' in err && 'title' in err) {
          setError(err as TryOnError);
        } else {
          setError({
            code: 'PHOTO_DECODE_FAILED',
            title: 'Could not read photo',
            message:
              err instanceof Error
                ? err.message
                : 'Please choose a standard JPEG, PNG, or WebP portrait photo.',
            canUsePhotoFallback: true,
          });
        }
        setStage('error');
      }
    },
    [getTracker, stopCameraOnly],
  );

  const handleTelemetry = useCallback((nextFps: number, frame: FaceTrackFrame | null) => {
    setFps(nextFps);
    setLatestFrame(frame);
  }, []);

  if (!isOpen) return null;

  const isStageActive = stage === 'live' || stage === 'photo';
  const showNoFaceBanner = isStageActive && (!latestFrame || !latestFrame.detected);

  return (
    <div
      className="tryon-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Virtual Try-On — ${activeProduct?.name ?? productName}`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handlePhotoSelected}
      />

      {/* Top Controls */}
      <header className="tryon-topbar">
        {standalone ? (
          <span
            className="icon-pill"
            style={{
              fontFamily: 'var(--font-serif)',
              letterSpacing: '0.18em',
              color: 'var(--gold-soft)',
            }}
          >
            AURELIA
          </span>
        ) : (
          <button type="button" className="icon-pill" onClick={handleClose} aria-label="Close try-on">
            ✕ Close
          </button>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          {isStageActive && (
            <>
              <button
                type="button"
                className={`icon-pill ${showAdjustBar ? 'active' : ''}`}
                onClick={() => setShowAdjustBar((v) => !v)}
              >
                Adjust
              </button>
              <button
                type="button"
                className={`icon-pill ${showDebugHud ? 'active' : ''}`}
                onClick={() => setShowDebugHud((v) => !v)}
              >
                {showDebugHud ? 'Debug: ON' : 'Debug'}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Camera / Photo Canvas Stage */}
      <TryOnStage
        mode={stage === 'photo' ? 'photo' : 'live'}
        isActive={isStageActive}
        tracker={getTracker()}
        videoRef={videoRef}
        photoSource={photo?.source ?? null}
        photoSize={photo ? { width: photo.width, height: photo.height } : null}
        photoFrame={photoFrame}
        activeProduct={activeProduct}
        adjustment={activeAdjustment}
        assetVersion={assetVersion}
        showDebugOverlay={showDebugHud}
        debugOptions={debugOptions}
        onDragOffset={handleDragOffset}
        onTelemetry={handleTelemetry}
      />

      {/* Optional Debug Telemetry Overlay */}
      {isStageActive && showDebugHud && (
        <DebugHud
          fps={fps}
          frame={latestFrame}
          options={debugOptions}
          onChangeOptions={setDebugOptions}
        />
      )}

      {/* Position Your Face / No Face Guide */}
      {showNoFaceBanner && (
        <div className="face-guide-banner" role="status" aria-live="polite">
          {stage === 'photo'
            ? 'No face detected — try a clearer front-facing photo'
            : 'Position your face inside the oval with even lighting'}
        </div>
      )}

      {/* 1. Pre-permission Consent Screen (used when opened from a product card) */}
      {stage === 'consent' && (
        <div className="tryon-center-overlay">
          <div className="tryon-card">
            <p className="product-category" style={{ marginBottom: 8 }}>
              Aurelia Virtual Studio
            </p>
            <h2>Try on {activeProduct?.name ?? productName}</h2>
            <p>
              We use your front camera to locate facial landmarks in real time.{' '}
              <strong>All processing runs privately in your browser</strong> — camera frames and
              photos are never uploaded to any server.
            </p>
            <div className="tryon-card-actions">
              <button type="button" className="btn-gold" onClick={startLiveCamera}>
                Enable Live Camera
              </button>
              <button type="button" className="btn-ghost" onClick={triggerPhotoPicker}>
                Upload a Photo Instead
              </button>
            </div>
            <p className="disclaimer-text" style={{ marginTop: 16, marginBottom: 0 }}>
              Size and appearance are approximate.
            </p>
          </div>
        </div>
      )}

      {/* 2. Loading Progress Overlay */}
      {stage === 'loading' && (
        <div className="tryon-center-overlay">
          <div className="tryon-card">
            <h2>Preparing Face Tracking</h2>
            <p>{progress.message}</p>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={progress.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <div className="progress-label">{progress.percent}%</div>
            <p className="disclaimer-text" style={{ marginTop: 14, marginBottom: 14 }}>
              All processing runs privately in your browser — frames are never uploaded.
            </p>
            <div className="tryon-card-actions">
              <button type="button" className="btn-gold" onClick={startLiveCamera}>
                Allow Camera
              </button>
              <button type="button" className="btn-ghost" onClick={triggerPhotoPicker}>
                Upload a Photo Instead
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Paused when browser tab was hidden */}
      {stage === 'paused-hidden' && (
        <div className="tryon-center-overlay">
          <div className="tryon-card">
            <h2>Camera Paused</h2>
            <p>
              Your camera was automatically stopped when you switched tabs to protect your privacy
              and battery.
            </p>
            <div className="tryon-card-actions">
              <button type="button" className="btn-gold" onClick={startLiveCamera}>
                Resume Live Camera
              </button>
              <button type="button" className="btn-ghost" onClick={triggerPhotoPicker}>
                Upload a Photo Instead
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Error Handling Overlay */}
      {stage === 'error' && error && (
        <div className="tryon-center-overlay">
          <div className="tryon-card">
            <h2 style={{ color: '#fca5a5' }}>{error.title}</h2>
            <p>{error.message}</p>
            <div className="tryon-card-actions">
              {error.code !== 'INSECURE_CONTEXT' && error.code !== 'UNSUPPORTED_BROWSER' && (
                <button type="button" className="btn-gold" onClick={startLiveCamera}>
                  Retry Camera
                </button>
              )}
              {error.canUsePhotoFallback && (
                <button type="button" className="btn-ghost" onClick={triggerPhotoPicker}>
                  Upload a Photo Instead
                </button>
              )}
              {!standalone && (
                <button type="button" className="btn-ghost" onClick={handleClose}>
                  Return to Product
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Dock: Fine-Tune Controls + Product Strip + Camera/Photo Switch */}
      {isStageActive && (
        <footer className="tryon-bottombar">
          {/* Fine-tune move & resize controls (remembered per category) */}
          {showAdjustBar && activeProduct && (
            <div className="adjust-panel" aria-label="Fine-tune necklace position and size">
              <div className="adjust-header">
                <span className="adjust-hint">Drag on screen to move necklace</span>
                <button type="button" className="adjust-reset" onClick={handleResetAdjustment}>
                  Reset
                </button>
              </div>
              <label className="adjust-slider-row">
                <span>Size</span>
                <input
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.02}
                  value={activeAdjustment.scale}
                  onChange={(e) => {
                    const nextScale = Number.parseFloat(e.target.value);
                    updateActiveAdjustment((prev) => ({ ...prev, scale: nextScale }));
                  }}
                />
                <span className="adjust-val">{Math.round(activeAdjustment.scale * 100)}%</span>
              </label>
            </div>
          )}

          {/* Switchable Necklace Product Strip (switches live without restarting camera) */}
          {products.length > 0 && (
            <div className="product-strip" role="listbox" aria-label="Select necklace to try on">
              {products.map((item) => {
                const isSelected = activeProduct?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`strip-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setActiveProductId(item.id)}
                  >
                    <div className="strip-thumb">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.images.thumbnail} alt={item.name} />
                    </div>
                    <div className="strip-info">
                      <span className="strip-name">{item.name}</span>
                      <span className="strip-price">{formatPrice(item.price, item.currency)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="tryon-mode-row">
            <button
              type="button"
              className={`icon-pill ${stage === 'live' ? 'active' : ''}`}
              onClick={() => {
                if (stage !== 'live') void startLiveCamera();
              }}
            >
              Live Camera
            </button>
            <button
              type="button"
              className={`icon-pill ${stage === 'photo' ? 'active' : ''}`}
              onClick={triggerPhotoPicker}
            >
              {stage === 'photo' ? 'Change Photo' : 'Upload Photo'}
            </button>
          </div>
          <p className="disclaimer-text">
            Drag to adjust position · Size and appearance are approximate
          </p>
        </footer>
      )}
    </div>
  );
}
