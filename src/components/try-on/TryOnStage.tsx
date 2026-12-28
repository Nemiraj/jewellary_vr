'use client';

import { useEffect, useRef, useState } from 'react';
import type { FaceTracker } from '@/lib/face-tracker';
import { JewelleryCanvasRenderer } from '@/lib/renderers/jewellery-canvas-renderer';
import type { OverlayRenderer } from '@/lib/renderers/types';
import type { CategoryAdjustment, JewelleryProduct } from '@/types/product';
import type { DebugRenderOptions, FaceTrackFrame } from '@/types/tracking';

interface TryOnStageProps {
  mode: 'live' | 'photo';
  isActive: boolean;
  tracker: FaceTracker;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  photoSource: HTMLCanvasElement | HTMLImageElement | null;
  photoSize: { width: number; height: number } | null;
  photoFrame: FaceTrackFrame | null;
  activeProduct: JewelleryProduct | null;
  adjustment: CategoryAdjustment;
  assetVersion: number;
  showDebugOverlay: boolean;
  debugOptions: DebugRenderOptions;
  onDragOffset: (dxFaceUnits: number, dyFaceUnits: number) => void;
  onTelemetry: (fps: number, frame: FaceTrackFrame | null) => void;
}

export function TryOnStage({
  mode,
  isActive,
  tracker,
  videoRef,
  photoSource,
  photoSize,
  photoFrame,
  activeProduct,
  adjustment,
  assetVersion,
  showDebugOverlay,
  debugOptions,
  onDragOffset,
  onTelemetry,
}: TryOnStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<OverlayRenderer | null>(null);

  const productRef = useRef(activeProduct);
  const adjustmentRef = useRef(adjustment);
  const showDebugRef = useRef(showDebugOverlay);
  const debugOptionsRef = useRef(debugOptions);
  const onTelemetryRef = useRef(onTelemetry);
  const lastFrameRef = useRef<FaceTrackFrame | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);

  useEffect(() => {
    productRef.current = activeProduct;
  }, [activeProduct]);

  useEffect(() => {
    adjustmentRef.current = adjustment;
  }, [adjustment]);

  useEffect(() => {
    showDebugRef.current = showDebugOverlay;
  }, [showDebugOverlay]);

  useEffect(() => {
    debugOptionsRef.current = debugOptions;
  }, [debugOptions]);

  useEffect(() => {
    onTelemetryRef.current = onTelemetry;
  }, [onTelemetry]);

  // Instantiate decoupled renderer & keep canvas matched to viewport size + DPR
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const renderer = new JewelleryCanvasRenderer(canvas);
    rendererRef.current = renderer;

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);
    window.addEventListener('orientationchange', syncSize);

    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', syncSize);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Live VIDEO tracking & rendering loop (rAF)
  useEffect(() => {
    if (!isActive || mode !== 'live') return;

    rendererRef.current?.resetSmoothing();

    let rafId = 0;
    let lastVideoTime = -1;
    let lastTrackFrame: FaceTrackFrame | null = null;
    let fpsFrames = 0;
    let fpsWindowStart = performance.now();
    let currentFps = 0;
    let lastTelemetryPush = 0;

    const tick = (nowMs: number) => {
      rafId = window.requestAnimationFrame(tick);

      const video = videoRef.current;
      const renderer = rendererRef.current;
      if (!video || !renderer || video.readyState < 2 || video.videoWidth === 0) {
        return;
      }

      // Only run MediaPipe inference when a new camera frame has arrived
      if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        lastTrackFrame = tracker.detectVideoFrame(video, nowMs);
        lastFrameRef.current = lastTrackFrame;
        fpsFrames++;
      }

      renderer.render({
        source: video,
        sourceWidth: video.videoWidth,
        sourceHeight: video.videoHeight,
        mirrorDisplay: true,
        fitMode: 'cover',
        frame: lastTrackFrame,
        product: productRef.current,
        adjustment: adjustmentRef.current,
        showDebugOverlay: showDebugRef.current,
        debugOptions: debugOptionsRef.current,
      });

      const elapsed = nowMs - fpsWindowStart;
      if (elapsed >= 500) {
        currentFps = (fpsFrames * 1000) / elapsed;
        fpsFrames = 0;
        fpsWindowStart = nowMs;
      }

      if (nowMs - lastTelemetryPush >= 160) {
        lastTelemetryPush = nowMs;
        onTelemetryRef.current(currentFps, lastTrackFrame);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isActive, mode, tracker, videoRef]);

  // Static PHOTO rendering (re-renders immediately when product, adjustment, or debug toggles change)
  useEffect(() => {
    if (!isActive || mode !== 'photo' || !photoSource || !photoSize) return;

    lastFrameRef.current = photoFrame;
    rendererRef.current?.resetSmoothing();

    const renderPhoto = () => {
      const renderer = rendererRef.current;
      const container = containerRef.current;
      if (!renderer || !container) return;
      const rect = container.getBoundingClientRect();
      renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1);
      renderer.render({
        source: photoSource,
        sourceWidth: photoSize.width,
        sourceHeight: photoSize.height,
        mirrorDisplay: false,
        fitMode: 'contain',
        frame: photoFrame,
        product: activeProduct,
        adjustment,
        showDebugOverlay,
        debugOptions,
      });
    };

    renderPhoto();
    const onResize = () => renderPhoto();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [
    isActive,
    mode,
    photoSource,
    photoSize,
    photoFrame,
    activeProduct,
    adjustment,
    assetVersion,
    showDebugOverlay,
    debugOptions,
  ]);

  // Direct canvas pointer dragging so user can fine-tune necklace position naturally
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isActive || !activeProduct) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dxPx = e.clientX - drag.lastX;
    const dyPx = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    // Normalize drag pixels against current on-screen face size so movement feels 1:1
    const container = containerRef.current;
    const frame = lastFrameRef.current;
    let facePx = 220;
    if (container && frame?.iris && frame.sourceWidth > 0 && frame.sourceHeight > 0) {
      const rect = container.getBoundingClientRect();
      const sx = rect.width / frame.sourceWidth;
      const sy = rect.height / frame.sourceHeight;
      const vpScale = mode === 'live' ? Math.max(sx, sy) : Math.min(sx, sy);
      facePx = Math.max(80, frame.iris.faceWidthPx * vpScale);
    }

    onDragOffset(dxPx / facePx, dyPx / (facePx * 1.25));
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div ref={containerRef} className="tryon-stage">
      {/* Hidden unmirrored video source; only the canvas display is mirrored */}
      <video ref={videoRef} className="tryon-hidden-video" playsInline muted autoPlay />
      <canvas
        ref={canvasRef}
        className={`tryon-canvas ${isDragging ? 'dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      />
    </div>
  );
}
