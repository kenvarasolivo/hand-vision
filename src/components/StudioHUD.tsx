import React, { useEffect, useState } from 'react';
import {
  Camera,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  Frame,
  Hand,
  HelpCircle,
  Layers,
  Orbit,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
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
import { OpticalMark } from './ChromeOrnaments';

interface StudioHUDProps {
  controls: StudioControls;
  telemetry: TelemetryState;
  snapshotFlash: boolean;
  modeToast: string | null;
  onUpdateControls: (patch: Partial<StudioControls>) => void;
  onSnapshot: () => void;
  onToggleRecord: () => void;
  onExit: () => void;
}

interface ModeMeta {
  id: StudioMode;
  label: string;
  shortLabel: string;
  accent: string;
}

const MODE_LIST: readonly ModeMeta[] = [
  { id: 'box', label: '4-Point Portal', shortLabel: 'Portal', accent: '#34f585' },
  { id: 'strange', label: 'Eldritch Rings', shortLabel: 'Eldritch', accent: '#ff9f0a' },
  { id: 'rasengan', label: 'Rasengan', shortLabel: 'Rasengan', accent: '#64d2ff' },
  { id: 'gun', label: 'Finger Blaster', shortLabel: 'Blaster', accent: '#ff453a' },
];

const SHORTCUTS = [
  { key: 'G', label: 'Cycle mode' },
  { key: '1–6', label: 'Switch optical look' },
  { key: 'Space', label: 'Freeze / resume' },
  { key: 'S', label: 'Toggle hand mesh' },
  { key: 'B', label: 'Swap portal pair' },
  { key: 'H', label: 'Hide / show HUD' },
] as const;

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

function humanizePoseHint(raw: string): string {
  const upper = raw.toUpperCase();
  if (upper === 'SHOW HANDS') return 'Show hands in frame';
  if (upper.startsWith('3-TIER STACK')) return '3-Layer Portal · Pinch to switch look';
  if (upper.startsWith('2-TIER STACK')) return '2-Layer Portal · Extend ring fingers for 3rd';
  if (upper.startsWith('EXTEND MIDDLE + RING')) return 'Portal active · Extend middle & ring to stack';
  if (upper.startsWith('1-HAND TRIANGLE')) return '1-Hand Portal · Pinch to cycle look';
  if (upper.startsWith('DUAL PORTALS')) return 'Dual Rings · Pinch to switch look';
  if (upper.startsWith('1 PALM ACTIVE')) return '1 Ring active · Open both palms for dual';
  if (upper.startsWith('BACK OF HAND')) return 'Turn palm toward camera';
  if (upper.startsWith('OPEN PALM')) return 'Open palms facing camera';
  if (upper.startsWith('DUAL GUNS LOCKED')) return 'Dual Blaster · Drop thumb to fire';
  if (upper.startsWith('GUN LOCKED')) return 'Blaster ready · Drop thumb or flick up';
  if (upper.startsWith('EXTEND INDEX + MIDDLE')) return 'Aim with index & middle fingers';

  // Fallback sentence-case
  const trimmed = raw.trim().toLowerCase();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function ModeIcon({ id, size = 15 }: { id: StudioMode; size?: number }) {
  switch (id) {
    case 'box':
      return <Frame size={size} strokeWidth={1.9} />;
    case 'strange':
      return <Flame size={size} strokeWidth={1.9} />;
    case 'rasengan':
      return <Orbit size={size} strokeWidth={1.9} />;
    case 'gun':
      return <Crosshair size={size} strokeWidth={1.9} />;
  }
}

export const StudioHUD: React.FC<StudioHUDProps> = ({
  controls,
  telemetry,
  snapshotFlash,
  modeToast,
  onUpdateControls,
  onSnapshot,
  onToggleRecord,
  onExit,
}) => {
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileSheetTab, setMobileSheetTab] = useState<'looks' | 'adjust'>('looks');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const activePreset = BW_PRESETS.find((p) => p.id === controls.bwMode) ?? BW_PRESETS[0];
  const topPresetId = TOP_BW_THEME_PAIR[controls.bwMode];
  const topPreset = BW_PRESETS.find((p) => p.id === topPresetId) ?? BW_PRESETS[5];
  const ringPresetId = RING_BW_THEME_PAIR[controls.bwMode];
  const ringPreset = BW_PRESETS.find((p) => p.id === ringPresetId) ?? BW_PRESETS[2];
  const supportsFilters = controls.studioMode === 'box' || controls.studioMode === 'strange';

  // Keep mobile sheet tab sensible when switching to a mode without optical looks
  useEffect(() => {
    if (!supportsFilters && mobileSheetTab === 'looks') {
      setMobileSheetTab('adjust');
    }
  }, [supportsFilters, mobileSheetTab]);

  // Dismiss popovers on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        setMobileSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const resetAdjustments = () =>
    onUpdateControls({
      contrast: 1.0,
      grain: 0.35,
      fxIntensity: 0.85,
      smoothing: 0.35,
    });

  const dynamicIslandText = modeToast ?? humanizePoseHint(telemetry.poseHint);
  const resText =
    telemetry.videoWidth > 0 && telemetry.videoHeight > 0
      ? `${telemetry.videoWidth}×${telemetry.videoHeight}`
      : '';

  if (!controls.showHud) {
    return (
      <div className="hud-minimal-overlay">
        {modeToast && (
          <div className="dynamic-pill toast-active" role="status" aria-live="polite">
            <span className="pill-swatch" style={{ background: activePreset.swatch }} />
            <span>{modeToast}</span>
          </div>
        )}

        <div className="minimal-actions">
          {telemetry.isRecording && (
            <button
              type="button"
              className="glass-pill rec-pill"
              onClick={onToggleRecord}
              aria-label="Stop recording"
            >
              <span className="rec-indicator" />
              <span className="mono-num">{formatRecDuration(telemetry.recordingSeconds)}</span>
            </button>
          )}
          <button
            type="button"
            className="glass-pill restore-pill"
            onClick={() => onUpdateControls({ showHud: true })}
            title="Show Studio Controls (H)"
            aria-label="Show Studio Controls"
          >
            <Eye size={15} strokeWidth={2} />
            <span>Show Controls</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-hud" aria-label="Studio Controls">
      {/* ===========================
          TOP BAR (Desktop & Mobile)
         =========================== */}
      <header className="hud-top-zone">
        {/* Left Status Capsule */}
        <div className="glass-pill status-capsule">
          <span className="capsule-brand">
            <OpticalMark size={16} />
            <span className="capsule-brand-label">Hand Vision</span>
          </span>

          <span className="capsule-divider" aria-hidden="true" />

          <span
            className={`live-indicator ${
              telemetry.isRecording
                ? 'is-rec'
                : controls.frozen
                  ? 'is-paused'
                  : 'is-live'
            }`}
          >
            <span className="live-dot" />
            <span>
              {telemetry.isRecording
                ? `REC ${formatRecDuration(telemetry.recordingSeconds)}`
                : controls.frozen
                  ? 'Paused'
                  : 'Live'}
            </span>
          </span>

          <span className="capsule-divider desktop-only" aria-hidden="true" />

          <span className="telemetry-stat desktop-only" title={`Inference: ${telemetry.delegate}${resText ? ` · ${resText}` : ''}`}>
            <span className="mono-num">{telemetry.fps.toString().padStart(2, '0')}</span>
            <span className="stat-unit">fps</span>
          </span>

          <span className="capsule-divider" aria-hidden="true" />

          <span
            className="hand-status"
            aria-label={`${telemetry.handCount} of 2 hands tracked`}
            title={`${telemetry.handCount} of 2 hands tracked`}
          >
            <span className={`hand-pip ${telemetry.handCount >= 1 ? 'active' : ''}`} />
            <span className={`hand-pip ${telemetry.handCount >= 2 ? 'active' : ''}`} />
            <span className="hand-count mono-num desktop-only">{telemetry.handCount}/2</span>
          </span>
        </div>

        {/* Center Dynamic Pill (Live Gesture Guidance / Pinch Toast) */}
        <div
          className={`dynamic-pill ${modeToast ? 'toast-active' : ''}`}
          role="status"
          aria-live="polite"
        >
          {supportsFilters && (
            <span
              className="pill-swatch"
              style={{ background: activePreset.swatch }}
              aria-hidden="true"
            />
          )}
          <span className="dynamic-pill-text">{dynamicIslandText}</span>
        </div>

        {/* Right Quick Action Cluster */}
        <div className="top-right-actions">
          <button
            type="button"
            className={`glass-icon-btn desktop-only ${inspectorOpen ? 'active' : ''}`}
            onClick={() => setInspectorOpen((open) => !open)}
            aria-label={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
            aria-expanded={inspectorOpen}
            title={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
          >
            <SlidersHorizontal size={16} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className="glass-icon-btn"
            onClick={() => onUpdateControls({ showHud: false })}
            aria-label="Hide HUD"
            title="Hide Controls (H)"
          >
            <EyeOff size={16} strokeWidth={1.9} />
          </button>

          <button
            type="button"
            className="glass-icon-btn"
            onClick={onExit}
            aria-label="Exit studio and stop camera"
            title="Exit Studio"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>
      </header>

      {/* ===========================
          DESKTOP FLOATING INSPECTOR
         =========================== */}
      <aside
        className={`desktop-inspector ${inspectorOpen ? 'open' : 'closed'}`}
        aria-label="Optical Inspector"
        aria-hidden={!inspectorOpen}
      >
        <div className="inspector-scroll">
          {/* Section 1: Studio Modes */}
          <section className="inspector-section">
            <div className="inspector-section-head">
              <span className="inspector-label">Mode</span>
              <span className="inspector-sub">Key G</span>
            </div>

            <div className="inspector-mode-grid">
              {MODE_LIST.map((item) => {
                const isActive = controls.studioMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isActive}
                    className={`inspector-mode-btn ${isActive ? 'active' : ''}`}
                    onClick={() => onUpdateControls({ studioMode: item.id })}
                    style={{ '--tile-accent': item.accent } as React.CSSProperties}
                  >
                    <span className="inspector-mode-icon">
                      <ModeIcon id={item.id} size={15} />
                    </span>
                    <span className="inspector-mode-label">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Section 2: Optical Looks */}
          {supportsFilters && (
            <section className="inspector-section">
              <div className="inspector-section-head">
                <span className="inspector-label">Optical Look</span>
                <span
                  className="pinch-indicators"
                  title="Pinch left thumb+index for previous look, right for next"
                >
                  <span className={`pinch-badge ${telemetry.pinchArmed[0] ? 'armed' : ''}`}>
                    L
                  </span>
                  <span className={`pinch-badge ${telemetry.pinchArmed[1] ? 'armed' : ''}`}>
                    R
                  </span>
                </span>
              </div>

              <div className="look-list" role="radiogroup" aria-label="Optical looks">
                {BW_PRESETS.map((preset) => {
                  const isActive = controls.bwMode === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      className={`look-row ${isActive ? 'active' : ''}`}
                      onClick={() => onUpdateControls({ bwMode: preset.id as BwModeId })}
                      title={preset.description}
                    >
                      <span
                        className="look-swatch"
                        style={{ background: preset.swatch }}
                        aria-hidden="true"
                      />
                      <span className="look-name">{preset.name}</span>
                      <span className="look-check" aria-hidden="true">
                        {isActive ? (
                          <Check size={13} strokeWidth={2.5} />
                        ) : (
                          <span className="look-key mono-num">{preset.key}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {controls.studioMode === 'box' && (
                <div
                  className="layer-bar"
                  title="Extend middle & ring fingers to stack 2nd and 3rd optical layers"
                >
                  <span className="layer-pill active">
                    <span className="layer-dot" style={{ background: activePreset.swatch }} />
                    <span>1 · {activePreset.shortName}</span>
                  </span>
                  <span className={`layer-pill ${telemetry.topBoxActive ? 'active' : ''}`}>
                    <span className="layer-dot" style={{ background: topPreset.swatch }} />
                    <span>2 · {topPreset.shortName}</span>
                  </span>
                  <span className={`layer-pill ${telemetry.ringBoxActive ? 'active' : ''}`}>
                    <span className="layer-dot" style={{ background: ringPreset.swatch }} />
                    <span>3 · {ringPreset.shortName}</span>
                  </span>
                </div>
              )}
            </section>
          )}

          {/* Section 3: Adjustments */}
          <section className="inspector-section">
            <div className="inspector-section-head">
              <span className="inspector-label">Adjustments</span>
              <button
                type="button"
                className="text-reset-btn"
                onClick={resetAdjustments}
                title="Reset sliders to default"
              >
                <RotateCcw size={11} strokeWidth={2.2} />
                <span>Reset</span>
              </button>
            </div>

            <div className="slider-stack">
              {supportsFilters && (
                <>
                  <label className="studio-slider-field">
                    <span className="slider-header">
                      <span>Contrast</span>
                      <span className="slider-value mono-num">
                        {controls.contrast.toFixed(2)}
                      </span>
                    </span>
                    <input
                      type="range"
                      className="studio-range"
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

                  <label className="studio-slider-field">
                    <span className="slider-header">
                      <span>Texture &amp; Prism</span>
                      <span className="slider-value mono-num">
                        {Math.round(controls.grain * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      className="studio-range"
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
                <label className="studio-slider-field">
                  <span className="slider-header">
                    <span>Effect Intensity</span>
                    <span className="slider-value mono-num">
                      {Math.round(controls.fxIntensity * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    className="studio-range"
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

              <label className="studio-slider-field">
                <span className="slider-header">
                  <span>Tracking Smooth</span>
                  <span className="slider-value mono-num">
                    {controls.smoothing.toFixed(2)}
                  </span>
                </span>
                <input
                  type="range"
                  className="studio-range"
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
            </div>
          </section>

          {/* Section 4: Overlays */}
          <section className="inspector-section">
            <div className="inspector-section-head">
              <span className="inspector-label">Overlays</span>
            </div>

            <div className="switch-stack">
              <button
                type="button"
                role="switch"
                aria-checked={controls.showSkeleton}
                className="switch-row"
                onClick={() =>
                  onUpdateControls({ showSkeleton: !controls.showSkeleton })
                }
              >
                <span className="switch-row-label">
                  <Hand size={14} strokeWidth={1.9} />
                  <span>Hand Mesh</span>
                </span>
                <span className={`studio-switch ${controls.showSkeleton ? 'on' : ''}`}>
                  <span className="studio-switch-knob" />
                </span>
              </button>

              {controls.studioMode === 'box' && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={controls.invertPairing}
                  className="switch-row"
                  onClick={() =>
                    onUpdateControls({ invertPairing: !controls.invertPairing })
                  }
                  title="Swap base edge pairing for opposing L-frames"
                >
                  <span className="switch-row-label">
                    <Layers size={14} strokeWidth={1.9} />
                    <span>Cross Pair</span>
                  </span>
                  <span className={`studio-switch ${controls.invertPairing ? 'on' : ''}`}>
                    <span className="studio-switch-knob" />
                  </span>
                </button>
              )}
            </div>
          </section>
        </div>
      </aside>

      {/* ===========================
          DESKTOP BOTTOM FLOATING DOCK
         =========================== */}
      <footer className="desktop-dock">
        <div className="dock-timecode mono-num" title={`Frame ${telemetry.frameCount}`}>
          {formatTimecode(telemetry.elapsedSeconds)}
        </div>

        <span className="capsule-divider" aria-hidden="true" />

        <button
          type="button"
          className={`dock-action-btn ${controls.frozen ? 'is-paused' : ''}`}
          onClick={() => onUpdateControls({ frozen: !controls.frozen })}
          title={controls.frozen ? 'Resume live feed (Space)' : 'Freeze frame (Space)'}
        >
          {controls.frozen ? (
            <Play size={14} fill="currentColor" />
          ) : (
            <Pause size={14} strokeWidth={2.2} />
          )}
          <span>{controls.frozen ? 'Resume' : 'Freeze'}</span>
        </button>

        <button
          type="button"
          className={`dock-shutter-btn ${snapshotFlash ? 'saved' : ''}`}
          onClick={onSnapshot}
          title="Save PNG snapshot"
        >
          {snapshotFlash ? (
            <>
              <Check size={15} strokeWidth={2.6} />
              <span>Saved</span>
            </>
          ) : (
            <>
              <Camera size={15} strokeWidth={2} />
              <span>Photo</span>
            </>
          )}
        </button>

        <button
          type="button"
          className={`dock-record-btn ${telemetry.isRecording ? 'recording' : ''}`}
          onClick={onToggleRecord}
          title={telemetry.isRecording ? 'Stop recording' : 'Record WebM video'}
        >
          <span className="record-glyph" aria-hidden="true" />
          <span className={telemetry.isRecording ? 'mono-num' : ''}>
            {telemetry.isRecording
              ? formatRecDuration(telemetry.recordingSeconds)
              : 'Record'}
          </span>
        </button>

        <span className="capsule-divider" aria-hidden="true" />

        <div className="shortcuts-anchor">
          <button
            type="button"
            className={`dock-help-btn ${shortcutsOpen ? 'active' : ''}`}
            onClick={() => setShortcutsOpen((open) => !open)}
            aria-label="Keyboard shortcuts"
            aria-expanded={shortcutsOpen}
            title="Keyboard shortcuts"
          >
            <HelpCircle size={15} strokeWidth={1.9} />
          </button>

          {shortcutsOpen && (
            <div className="shortcuts-popover" role="dialog" aria-label="Keyboard shortcuts">
              <div className="shortcuts-popover-title">Shortcuts</div>
              <ul className="shortcuts-list">
                {SHORTCUTS.map((item) => (
                  <li key={item.key} className="shortcut-item">
                    <span>{item.label}</span>
                    <kbd className="mono-num">{item.key}</kbd>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </footer>

      {/* ===========================
          MOBILE CAMERA BOTTOM DECK
         =========================== */}
      <div className="mobile-camera-deck">
        {/* Mode Pill Switcher */}
        <div className="mobile-mode-strip" role="tablist" aria-label="Studio modes">
          {MODE_LIST.map((item) => {
            const isActive = controls.studioMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`mobile-mode-pill ${isActive ? 'active' : ''}`}
                onClick={() => onUpdateControls({ studioMode: item.id })}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Native-feel Tactile Camera Shutter Deck */}
        <div className="mobile-shutter-row">
          <button
            type="button"
            className={`mobile-round-btn ${mobileSheetOpen ? 'active' : ''}`}
            onClick={() => setMobileSheetOpen(true)}
            aria-label="Open optical looks and adjustments"
          >
            {supportsFilters ? (
              <span
                className="mobile-swatch-ring"
                style={{ background: activePreset.swatch }}
              />
            ) : (
              <SlidersHorizontal size={20} strokeWidth={1.9} />
            )}
          </button>

          <div className="mobile-capture-cluster">
            <button
              type="button"
              className={`mobile-shutter-trigger ${snapshotFlash ? 'saved' : ''}`}
              onClick={onSnapshot}
              aria-label="Take snapshot"
            >
              <span className="mobile-shutter-inner">
                {snapshotFlash && <Check size={22} strokeWidth={2.8} />}
              </span>
            </button>

            <button
              type="button"
              className={`mobile-record-trigger ${telemetry.isRecording ? 'recording' : ''}`}
              onClick={onToggleRecord}
              aria-label={telemetry.isRecording ? 'Stop recording' : 'Start recording'}
            >
              <span className="mobile-record-inner" />
            </button>
          </div>

          <button
            type="button"
            className={`mobile-round-btn ${controls.frozen ? 'is-paused' : ''}`}
            onClick={() => onUpdateControls({ frozen: !controls.frozen })}
            aria-label={controls.frozen ? 'Resume live feed' : 'Freeze frame'}
          >
            {controls.frozen ? (
              <Play size={19} fill="currentColor" />
            ) : (
              <Pause size={19} strokeWidth={2.1} />
            )}
          </button>
        </div>
      </div>

      {/* ===========================
          MOBILE BOTTOM SHEET
         =========================== */}
      {mobileSheetOpen && (
        <div
          className="mobile-sheet-backdrop"
          onClick={() => setMobileSheetOpen(false)}
          role="presentation"
        >
          <div
            className="mobile-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Studio settings"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-grabber" aria-hidden="true" />

            <div className="sheet-header">
              {supportsFilters ? (
                <div className="sheet-segmented" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mobileSheetTab === 'looks'}
                    className={`sheet-segment ${mobileSheetTab === 'looks' ? 'active' : ''}`}
                    onClick={() => setMobileSheetTab('looks')}
                  >
                    Optical Looks
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mobileSheetTab === 'adjust'}
                    className={`sheet-segment ${mobileSheetTab === 'adjust' ? 'active' : ''}`}
                    onClick={() => setMobileSheetTab('adjust')}
                  >
                    Adjust
                  </button>
                </div>
              ) : (
                <span className="sheet-title">Adjustments</span>
              )}

              <button
                type="button"
                className="sheet-done-btn"
                onClick={() => setMobileSheetOpen(false)}
              >
                Done
              </button>
            </div>

            <div className="sheet-body">
              {supportsFilters && mobileSheetTab === 'looks' ? (
                <div className="mobile-looks-grid">
                  {BW_PRESETS.map((preset) => {
                    const isActive = controls.bwMode === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={isActive}
                        className={`mobile-look-tile ${isActive ? 'active' : ''}`}
                        onClick={() =>
                          onUpdateControls({ bwMode: preset.id as BwModeId })
                        }
                      >
                        <span
                          className="mobile-look-orb"
                          style={{ background: preset.swatch }}
                        />
                        <span className="mobile-look-label">{preset.name}</span>
                        {isActive && (
                          <span className="mobile-look-badge" aria-hidden="true">
                            <Check size={11} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="sheet-adjust-stack">
                  <div className="slider-stack">
                    {supportsFilters && (
                      <>
                        <label className="studio-slider-field">
                          <span className="slider-header">
                            <span>Contrast</span>
                            <span className="slider-value mono-num">
                              {controls.contrast.toFixed(2)}
                            </span>
                          </span>
                          <input
                            type="range"
                            className="studio-range"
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
                              onUpdateControls({
                                contrast: parseFloat(e.target.value),
                              })
                            }
                          />
                        </label>

                        <label className="studio-slider-field">
                          <span className="slider-header">
                            <span>Texture &amp; Prism</span>
                            <span className="slider-value mono-num">
                              {Math.round(controls.grain * 100)}%
                            </span>
                          </span>
                          <input
                            type="range"
                            className="studio-range"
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
                              onUpdateControls({
                                grain: parseFloat(e.target.value),
                              })
                            }
                          />
                        </label>
                      </>
                    )}

                    {controls.studioMode !== 'box' && (
                      <label className="studio-slider-field">
                        <span className="slider-header">
                          <span>Effect Intensity</span>
                          <span className="slider-value mono-num">
                            {Math.round(controls.fxIntensity * 100)}%
                          </span>
                        </span>
                        <input
                          type="range"
                          className="studio-range"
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
                            onUpdateControls({
                              fxIntensity: parseFloat(e.target.value),
                            })
                          }
                        />
                      </label>
                    )}

                    <label className="studio-slider-field">
                      <span className="slider-header">
                        <span>Tracking Smooth</span>
                        <span className="slider-value mono-num">
                          {controls.smoothing.toFixed(2)}
                        </span>
                      </span>
                      <input
                        type="range"
                        className="studio-range"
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
                          onUpdateControls({
                            smoothing: parseFloat(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>

                  <div className="switch-stack">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={controls.showSkeleton}
                      className="switch-row"
                      onClick={() =>
                        onUpdateControls({ showSkeleton: !controls.showSkeleton })
                      }
                    >
                      <span className="switch-row-label">
                        <Hand size={15} strokeWidth={1.9} />
                        <span>Hand Mesh</span>
                      </span>
                      <span className={`studio-switch ${controls.showSkeleton ? 'on' : ''}`}>
                        <span className="studio-switch-knob" />
                      </span>
                    </button>

                    {controls.studioMode === 'box' && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={controls.invertPairing}
                        className="switch-row"
                        onClick={() =>
                          onUpdateControls({ invertPairing: !controls.invertPairing })
                        }
                      >
                        <span className="switch-row-label">
                          <Layers size={15} strokeWidth={1.9} />
                          <span>Cross Pair</span>
                        </span>
                        <span
                          className={`studio-switch ${controls.invertPairing ? 'on' : ''}`}
                        >
                          <span className="studio-switch-knob" />
                        </span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    className="sheet-reset-btn"
                    onClick={resetAdjustments}
                  >
                    <RotateCcw size={14} strokeWidth={2} />
                    <span>Reset Adjustments</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
