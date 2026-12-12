import React, { useState } from 'react';
import {
  ArrowRight,
  Camera,
  ChevronLeft,
  ChevronRight,
  Circle,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  Frame,
  Hand,
  Orbit,
  Pause,
  Play,
  Sliders,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  BW_PRESETS,
  BwModeId,
  RING_BW_THEME_PAIR,
  StudioControls,
  StudioMode,
  TOP_BW_THEME_PAIR,
  TelemetryState,
} from '../types';
import { ChromeStar, WireframeGlobe } from './ChromeOrnaments';

interface StudioHUDProps {
  controls: StudioControls;
  telemetry: TelemetryState;
  snapshotFlash: boolean;
  modeToast: string | null;
  onUpdateControls: (patch: Partial<StudioControls>) => void;
  onSnapshot: () => void;
  onToggleRecord: () => void;
}

const MODE_META: Record<StudioMode, { code: string; label: string; className: string }> = {
  box: { code: '01', label: '4-PT BOX', className: 'fx-box' },
  strange: { code: '02', label: 'DR. STRANGE', className: 'fx-strange' },
  rasengan: { code: '03', label: 'RASENGAN', className: 'fx-rasengan' },
  gun: { code: '04', label: 'FINGER GUN', className: 'fx-gun' },
};

function formatTimecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalFrames = Math.floor(safe * 60);
  const ff = totalFrames % 60;
  const totalSec = Math.floor(totalFrames / 60);
  const ss = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mm = totalMin % 60;
  const hh = Math.floor(totalMin / 60) % 100;

  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

function formatRecDuration(seconds: number): string {
  const mm = Math.floor(seconds / 60);
  const ss = Math.floor(seconds % 60);
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function sliderPercent(value: number, min: number, max: number): string {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return `${pct.toFixed(1)}%`;
}

export const StudioHUD: React.FC<StudioHUDProps> = ({
  controls,
  telemetry,
  snapshotFlash,
  modeToast,
  onUpdateControls,
  onSnapshot,
  onToggleRecord,
}) => {
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const activePreset = BW_PRESETS.find((p) => p.id === controls.bwMode) ?? BW_PRESETS[0];
  const topPresetId = TOP_BW_THEME_PAIR[controls.bwMode];
  const topPreset = BW_PRESETS.find((p) => p.id === topPresetId) ?? BW_PRESETS[5];
  const ringPresetId = RING_BW_THEME_PAIR[controls.bwMode];
  const ringPreset = BW_PRESETS.find((p) => p.id === ringPresetId) ?? BW_PRESETS[2];
  const modeMeta = MODE_META[controls.studioMode];
  const resText =
    telemetry.videoWidth > 0 && telemetry.videoHeight > 0
      ? `${telemetry.videoWidth}×${telemetry.videoHeight}`
      : '—';

  if (!controls.showHud) {
    return (
      <>
        {modeToast && (
          <div className="mode-toast">
            <ChromeStar size={14} className="toast-star" />
            <span>{modeToast}</span>
          </div>
        )}
        <div className="hud-hidden-bar">
          {telemetry.isRecording && (
            <button
              type="button"
              className="hud-mini-rec"
              onClick={onToggleRecord}
              title="Stop recording"
            >
              <span className="rec-dot" />
              <span>REC {formatRecDuration(telemetry.recordingSeconds)}</span>
            </button>
          )}
          <button
            type="button"
            className="hud-restore-btn"
            onClick={() => onUpdateControls({ showHud: true })}
            title="Show Studio HUD (H)"
          >
            <Eye size={13} />
            <span>RESTORE HUD</span>
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="studio-hud" aria-label="Studio HUD">
      {/* Air-Pinch Filter Switch Toast */}
      {modeToast && (
        <div className="mode-toast">
          <ChromeStar size={14} className="toast-star" />
          <span>{modeToast}</span>
        </div>
      )}

      {/* Floating Liquid-Glass Top Telemetry Bar */}
      <header className="hud-topbar">
        <div className="hud-topbar-left">
          <span className="hud-brand">
            <ChromeStar size={16} className="brand-star" />
            <span className="chrome-wordmark">HAND.VISION</span>
          </span>
          <span className="hud-sep" />
          <span className="hud-path">SYS://{controls.studioMode.toUpperCase()}</span>
          <span className="hud-sep" />
          <span className="hud-chip" title="MediaPipe inference delegate">
            {telemetry.delegate}
          </span>
          <span
            className={`hud-chip ${controls.frozen ? 'hud-chip-warn' : 'hud-chip-live'}`}
          >
            <span className="chip-pulse" />
            {controls.frozen ? 'FROZEN' : 'LIVE 60HZ'}
          </span>
        </div>

        <div className="hud-topbar-right">
          <div className="hud-metric">
            <span className="hud-metric-label">FPS</span>
            <span className="hud-metric-value">
              {telemetry.fps.toString().padStart(2, '0')}
            </span>
          </div>

          <span className="hud-sep" />

          <div className="hud-metric hud-res-metric">
            <span className="hud-metric-label">RES</span>
            <span className="hud-metric-value">{resText}</span>
          </div>

          <span className="hud-sep hud-res-metric" />

          <div className="hud-metric">
            <span className="hud-metric-label">HANDS</span>
            <span
              className="hud-hands-dots"
              aria-label={`${telemetry.handCount} hands detected`}
            >
              <span className={`hand-dot ${telemetry.handCount >= 1 ? 'active' : ''}`} />
              <span className={`hand-dot ${telemetry.handCount >= 2 ? 'active' : ''}`} />
            </span>
            <span className="hud-metric-value">{telemetry.handCount}/2</span>
          </div>

          <span className="hud-sep hud-mode-metric" />

          <div className="hud-metric hud-mode-metric">
            <span className="hud-metric-label">MODE</span>
            <span className={`hud-fx-badge ${modeMeta.className}`}>
              {modeMeta.label}
              {controls.studioMode === 'box' && telemetry.boxCrossed ? ' · X' : ''}
            </span>
          </div>

          <span className="hud-sep hud-mode-metric" />

          <div className="hud-metric hud-mode-metric">
            <span className="hud-metric-label">FILTER</span>
            <span className="hud-filter-pill">
              <span
                className="hud-mini-orb"
                style={{ background: activePreset.swatch }}
              />
              <span className="hud-mode-badge">
                {activePreset.shortName}
                {controls.studioMode === 'box' && telemetry.topBoxActive
                  ? ` + ${topPreset.shortName}`
                  : ''}
                {controls.studioMode === 'box' && telemetry.ringBoxActive
                  ? ` + ${ringPreset.shortName}`
                  : ''}
              </span>
            </span>
          </div>
        </div>
      </header>

      {/* Collapsible Floating Liquid-Glass Control Dock */}
      <aside className={`hud-dock ${dockCollapsed ? 'collapsed' : ''}`}>
        <div className="dock-header">
          <div className="dock-title">
            <span className="window-dots" aria-hidden="true">
              <span className="win-dot" />
              <span className="win-dot" />
              <span className="win-dot" />
            </span>
            <Sliders size={12} className="dock-title-icon" />
            <span>{dockCollapsed ? 'DOCK' : 'SYS_CONTROLS'}</span>
          </div>
          <button
            type="button"
            className="dock-collapse-btn"
            onClick={() => setDockCollapsed((c) => !c)}
            aria-label={dockCollapsed ? 'Expand controls' : 'Collapse controls'}
            title={dockCollapsed ? 'Expand dock' : 'Collapse dock'}
          >
            {dockCollapsed ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
          </button>
        </div>

        {!dockCollapsed && (
          <div className="dock-body">
            {/* 01 // 4 Dedicated Spatial Modes */}
            <section className="dock-section">
              <div className="dock-section-label">
                <span className="section-heading">
                  <span className="section-num">01</span>
                  EFFECT MODE
                </span>
                <span className="dock-hint">KEY G</span>
              </div>

              <div className="shape-grid">
                <button
                  type="button"
                  className={`shape-btn ${controls.studioMode === 'box' ? 'active box' : ''}`}
                  onClick={() => onUpdateControls({ studioMode: 'box' })}
                  title="4-Point Box: Thumb+Index box; extend Middle & Ring fingers for 2–3 stacked filter layers; pinch L/R to cycle"
                >
                  <span className="shape-top">
                    <span className="shape-code">01</span>
                    <Frame size={12} />
                  </span>
                  <span className="shape-name">4-PT BOX</span>
                </button>
                <button
                  type="button"
                  className={`shape-btn ${controls.studioMode === 'strange' ? 'active strange' : ''}`}
                  onClick={() => onUpdateControls({ studioMode: 'strange' })}
                  title="Dual-hand Doctor Strange Eldritch portals (open palms facing forward)"
                >
                  <span className="shape-top">
                    <span className="shape-code">02</span>
                    <Flame size={12} />
                  </span>
                  <span className="shape-name">STRANGE</span>
                </button>
                <button
                  type="button"
                  className={`shape-btn ${controls.studioMode === 'rasengan' ? 'active rasengan' : ''}`}
                  onClick={() => onUpdateControls({ studioMode: 'rasengan' })}
                  title="2-Hand Naruto Rasengan (grows & shrinks with hand gap)"
                >
                  <span className="shape-top">
                    <span className="shape-code">03</span>
                    <Orbit size={12} />
                  </span>
                  <span className="shape-name">RASENGAN</span>
                </button>
                <button
                  type="button"
                  className={`shape-btn ${controls.studioMode === 'gun' ? 'active gun' : ''}`}
                  onClick={() => onUpdateControls({ studioMode: 'gun' })}
                  title="2-Finger Laser Gun (1 or 2 hands; drop thumb or flick up to fire)"
                >
                  <span className="shape-top">
                    <span className="shape-code">04</span>
                    <Crosshair size={12} />
                  </span>
                  <span className="shape-name">FINGER GUN</span>
                </button>
              </div>

              <div className="mode-status-bar">
                <span className="status-beacon" />
                <span>{telemetry.poseHint}</span>
              </div>
            </section>

            {/* 02 // Chromatic & Holographic Shader Filters */}
            {(controls.studioMode === 'box' || controls.studioMode === 'strange') && (
              <section className="dock-section">
                <div className="dock-section-label">
                  <span className="section-heading">
                    <span className="section-num">02</span>
                    OPTICAL FILTERS
                  </span>
                  <span
                    className="curl-arm-pills"
                    title="Pinch Left thumb+index for previous filter, Right thumb+index for next"
                  >
                    <span className={`arm-pill ${telemetry.pinchArmed[0] ? 'armed' : ''}`}>
                      ← L
                    </span>
                    <span className={`arm-pill ${telemetry.pinchArmed[1] ? 'armed' : ''}`}>
                      R →
                    </span>
                  </span>
                </div>

                <div className="mode-list">
                  {BW_PRESETS.map((preset) => {
                    const isActive = controls.bwMode === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`mode-btn ${isActive ? 'active' : ''}`}
                        onClick={() => onUpdateControls({ bwMode: preset.id as BwModeId })}
                        title={preset.description}
                      >
                        <span className="mode-key">{preset.code}</span>
                        <span
                          className="mode-swatch"
                          style={{ background: preset.swatch }}
                        />
                        <span className="mode-name">{preset.name}</span>
                        <span className="mode-trailing">
                          {isActive ? (
                            <ChromeStar size={12} />
                          ) : (
                            <ArrowRight size={11} />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {controls.studioMode === 'box' && (
                  <div
                    className="layer-stack-strip"
                    title="Extend Middle & Ring fingers to stack 2nd and 3rd filter layers"
                  >
                    <span className="layer-chip active">
                      <span
                        className="layer-dot"
                        style={{ background: activePreset.swatch }}
                      />
                      1·{activePreset.shortName}
                    </span>
                    <span className={`layer-chip ${telemetry.topBoxActive ? 'active' : ''}`}>
                      <span
                        className="layer-dot"
                        style={{ background: topPreset.swatch }}
                      />
                      2·{topPreset.shortName}
                    </span>
                    <span className={`layer-chip ${telemetry.ringBoxActive ? 'active' : ''}`}>
                      <span
                        className="layer-dot"
                        style={{ background: ringPreset.swatch }}
                      />
                      3·{ringPreset.shortName}
                    </span>
                  </div>
                )}
              </section>
            )}

            {/* 03 // Signal & Shader Tuning */}
            <section className="dock-section">
              <div className="dock-section-label">
                <span className="section-heading">
                  <span className="section-num">03</span>
                  SIGNAL TUNING
                </span>
                <button
                  type="button"
                  className="dock-reset-btn"
                  onClick={() =>
                    onUpdateControls({
                      contrast: 1.0,
                      grain: 0.35,
                      fxIntensity: 0.85,
                      smoothing: 0.35,
                    })
                  }
                  title="Reset parameters to studio defaults"
                >
                  RESET
                </button>
              </div>

              {(controls.studioMode === 'box' || controls.studioMode === 'strange') && (
                <>
                  <label className="slider-row">
                    <div className="slider-meta">
                      <span>Contrast</span>
                      <span className="slider-val">{controls.contrast.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.2}
                      step={0.05}
                      value={controls.contrast}
                      style={
                        {
                          '--fill': sliderPercent(controls.contrast, 0.5, 2.2),
                        } as React.CSSProperties
                      }
                      onChange={(e) =>
                        onUpdateControls({ contrast: parseFloat(e.target.value) })
                      }
                    />
                  </label>

                  <label className="slider-row">
                    <div className="slider-meta">
                      <span>Prism &amp; Texture</span>
                      <span className="slider-val">{Math.round(controls.grain * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={controls.grain}
                      style={
                        {
                          '--fill': sliderPercent(controls.grain, 0, 1),
                        } as React.CSSProperties
                      }
                      onChange={(e) =>
                        onUpdateControls({ grain: parseFloat(e.target.value) })
                      }
                    />
                  </label>
                </>
              )}

              {controls.studioMode !== 'box' && (
                <label className="slider-row">
                  <div className="slider-meta">
                    <span>FX Intensity</span>
                    <span className="slider-val">{Math.round(controls.fxIntensity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={controls.fxIntensity}
                    style={
                      {
                        '--fill': sliderPercent(controls.fxIntensity, 0, 1),
                      } as React.CSSProperties
                    }
                    onChange={(e) =>
                      onUpdateControls({ fxIntensity: parseFloat(e.target.value) })
                    }
                  />
                </label>
              )}

              <label className="slider-row">
                <div className="slider-meta">
                  <span>Tracking Smooth</span>
                  <span className="slider-val">{controls.smoothing.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1.0}
                  step={0.05}
                  value={controls.smoothing}
                  style={
                    {
                      '--fill': sliderPercent(controls.smoothing, 0.05, 1.0),
                    } as React.CSSProperties
                  }
                  onChange={(e) =>
                    onUpdateControls({ smoothing: parseFloat(e.target.value) })
                  }
                />
              </label>

              <div className="intensity-ruler" aria-hidden="true">
                <span className="ruler-label">SCALE</span>
                <span className="ruler-ticks" />
              </div>
            </section>

            {/* 04 // Overlays & Geometry */}
            <section className="dock-section">
              <div className="dock-section-label">
                <span className="section-heading">
                  <span className="section-num">04</span>
                  OVERLAYS
                </span>
                <WireframeGlobe size={13} className="dock-mini-globe" />
              </div>

              <div className="toggle-list">
                <button
                  type="button"
                  className={`toggle-row ${controls.showSkeleton ? 'on' : ''}`}
                  onClick={() =>
                    onUpdateControls({ showSkeleton: !controls.showSkeleton })
                  }
                >
                  <span className="toggle-label">
                    <Hand size={13} />
                    <span>Chrome Wireframe</span>
                  </span>
                  <span className="toggle-pill">{controls.showSkeleton ? 'ON' : 'OFF'}</span>
                </button>

                {controls.studioMode === 'box' && (
                  <button
                    type="button"
                    className={`toggle-row ${controls.invertPairing ? 'on' : ''}`}
                    onClick={() =>
                      onUpdateControls({ invertPairing: !controls.invertPairing })
                    }
                    title="Swap base edge pairing (Index-Index vs Thumb-Index) for opposing L-frames"
                  >
                    <span className="toggle-label">
                      <Sparkles size={13} />
                      <span>Cross Pair Mode</span>
                    </span>
                    <span className="toggle-pill">
                      {controls.invertPairing ? 'ALT' : 'STD'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="toggle-row"
                  onClick={() => onUpdateControls({ showHud: false })}
                  title="Hide Studio HUD (press H to restore)"
                >
                  <span className="toggle-label">
                    <EyeOff size={13} />
                    <span>Studio HUD</span>
                  </span>
                  <span className="toggle-pill">HIDE</span>
                </button>
              </div>
            </section>

            {/* Capture Deck */}
            <section className="dock-section dock-capture">
              <button
                type="button"
                className={`capture-btn ${snapshotFlash ? 'flash' : ''}`}
                onClick={onSnapshot}
                title="Download composited PNG snapshot"
              >
                <Camera size={13} />
                <span>{snapshotFlash ? 'SAVED' : 'SNAP'}</span>
              </button>

              <button
                type="button"
                className={`capture-btn ${telemetry.isRecording ? 'recording' : ''}`}
                onClick={onToggleRecord}
                title={telemetry.isRecording ? 'Stop WebM recording' : 'Record WebM video'}
              >
                {telemetry.isRecording ? (
                  <>
                    <Square size={11} fill="currentColor" />
                    <span>STOP {formatRecDuration(telemetry.recordingSeconds)}</span>
                  </>
                ) : (
                  <>
                    <Circle size={11} fill="currentColor" />
                    <span>REC</span>
                  </>
                )}
              </button>
            </section>
          </div>
        )}
      </aside>

      {/* Floating Liquid-Glass Bottom Timecode Bar */}
      <footer className="hud-bottombar">
        <div className="bottom-left">
          <span className="td-badge">TC // 60</span>
          <span className="timecode-readout">{formatTimecode(telemetry.elapsedSeconds)}</span>
          <span className="frame-readout" title="Rendered frame counter">
            F:{telemetry.frameCount.toString().padStart(5, '0')}
          </span>
          <span className="mini-wave" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
          </span>
        </div>

        <div className="bottom-center">
          <button
            type="button"
            className={`transport-btn ${controls.frozen ? 'paused' : 'playing'}`}
            onClick={() => onUpdateControls({ frozen: !controls.frozen })}
            title={controls.frozen ? 'Resume live feed (Space)' : 'Freeze frame (Space)'}
          >
            {controls.frozen ? <Play size={11} fill="currentColor" /> : <Pause size={11} />}
            <span>{controls.frozen ? 'RESUME' : 'FREEZE'}</span>
          </button>

          {telemetry.isRecording && (
            <span className="bottom-rec-status">
              <span className="rec-dot" />
              REC {formatRecDuration(telemetry.recordingSeconds)}
            </span>
          )}
        </div>

        <div className="bottom-right">
          <span className="shortcut-hint">
            <kbd>G</kbd> Mode <kbd>1–6</kbd> Filter <kbd>Space</kbd> Freeze <kbd>B</kbd> Pair{' '}
            <kbd>S</kbd> Mesh <kbd>H</kbd> HUD
          </span>
        </div>
      </footer>
    </div>
  );
};
