'use client';

import type { DebugRenderOptions, FaceTrackFrame } from '@/types/tracking';

interface DebugHudProps {
  fps: number;
  frame: FaceTrackFrame | null;
  options: DebugRenderOptions;
  onChangeOptions: (next: DebugRenderOptions) => void;
}

function fmtDeg(val: number | undefined): string {
  if (val === undefined || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)}°`;
}

export function DebugHud({ fps, frame, options, onChangeOptions }: DebugHudProps) {
  const toggle = (key: keyof DebugRenderOptions) => {
    onChangeOptions({ ...options, [key]: !options[key] });
  };

  return (
    <aside className="debug-hud" aria-label="Face tracking debug telemetry">
      <div className="debug-grid">
        <div>
          <span className="debug-metric-label">FPS / Mode</span>
          <span className="debug-metric-val">
            {frame?.mode === 'IMAGE' ? 'PHOTO' : `${fps.toFixed(0)} fps`} · {frame?.delegate ?? '—'}
          </span>
        </div>
        <div>
          <span className="debug-metric-label">Face / Points</span>
          <span className="debug-metric-val">
            {frame?.detected ? `Locked (${frame.landmarks.length})` : 'Searching…'}
          </span>
        </div>
        <div>
          <span className="debug-metric-label">Yaw / Pitch</span>
          <span className="debug-metric-val">
            {frame?.detected
              ? `${fmtDeg(frame.headPose.yawDeg)} / ${fmtDeg(frame.headPose.pitchDeg)}`
              : '—'}
          </span>
        </div>
        <div>
          <span className="debug-metric-label">Head Roll</span>
          <span className="debug-metric-val">
            {frame?.detected ? fmtDeg(frame.headPose.rollDeg) : '—'}
          </span>
        </div>
        <div>
          <span className="debug-metric-label">Iris Ø (px)</span>
          <span className="debug-metric-val">
            {frame?.iris ? `${frame.iris.avgDiameterPx.toFixed(1)} px` : '—'}
          </span>
        </div>
        <div>
          <span className="debug-metric-label">Scale (11.7mm)</span>
          <span className="debug-metric-val">
            {frame?.iris ? `${frame.iris.pxPerMm.toFixed(2)} px/mm` : '—'}
          </span>
        </div>
      </div>

      <div className="debug-toggles">
        <button
          type="button"
          className={`debug-chip ${options.showAllMeshPoints ? 'on' : ''}`}
          onClick={() => toggle('showAllMeshPoints')}
        >
          478 Mesh
        </button>
        <button
          type="button"
          className={`debug-chip ${options.showKeyAnchors ? 'on' : ''}`}
          onClick={() => toggle('showKeyAnchors')}
        >
          Anchors
        </button>
        <button
          type="button"
          className={`debug-chip ${options.showIrisGuides ? 'on' : ''}`}
          onClick={() => toggle('showIrisGuides')}
        >
          Iris
        </button>
        <button
          type="button"
          className={`debug-chip ${options.showLabels ? 'on' : ''}`}
          onClick={() => toggle('showLabels')}
        >
          Labels
        </button>
        <button
          type="button"
          className={`debug-chip ${options.showFaceGuide ? 'on' : ''}`}
          onClick={() => toggle('showFaceGuide')}
        >
          Guide
        </button>
      </div>
    </aside>
  );
}
