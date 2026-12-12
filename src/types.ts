export type BwModeId = 0 | 1 | 2 | 3 | 4 | 5;

/** 4 completely separate, zero-conflict studio modes (no auto-detect) */
export type StudioMode = 'box' | 'strange' | 'rasengan' | 'gun';

export interface BwPreset {
  id: BwModeId;
  key: '1' | '2' | '3' | '4' | '5' | '6';
  code: string;
  name: string;
  shortName: string;
  description: string;
  swatch: string;
  accent: string;
}

export const BW_PRESETS: readonly BwPreset[] = [
  {
    id: 0,
    key: '1',
    code: '01',
    name: 'Cyber Emerald',
    shortName: 'EMERALD',
    description: 'Electric obsidian-to-neon emerald optic with phosphor contour glow & scanlines',
    swatch: 'linear-gradient(135deg, #04140d 0%, #067a44 38%, #22f578 72%, #d8ffe6 100%)',
    accent: '#34f585',
  },
  {
    id: 1,
    key: '2',
    code: '02',
    name: 'Prism Noir',
    shortName: 'NOIR',
    description: 'Razor-sharp obsidian & silver contrast with subtle optical chromatic edge split',
    swatch: 'linear-gradient(135deg, #f8fafc 0%, #94a3b8 35%, #11131d 75%, #4f63ff 100%)',
    accent: '#e2e8f0',
  },
  {
    id: 2,
    key: '3',
    code: '03',
    name: 'Holo Prism',
    shortName: 'HOLO PRISM',
    description: 'Iridescent cobalt, prism cyan & ultraviolet liquid-glass color dispersion',
    swatch: 'linear-gradient(135deg, #5ce1ff 0%, #5b6cff 40%, #c06cff 74%, #fde68a 100%)',
    accent: '#6be8ff',
  },
  {
    id: 3,
    key: '4',
    code: '04',
    name: 'Cyber Bayer 4×4',
    shortName: 'BAYER 4×4',
    description: '4×4 ordered halftone dithering in obsidian cobalt and luminous chrome ice',
    swatch: 'repeating-conic-gradient(#0b1026 0% 25%, #b8e4ff 0% 50%) 50% / 8px 8px',
    accent: '#93d8ff',
  },
  {
    id: 4,
    key: '5',
    code: '05',
    name: 'Inverted B&W',
    shortName: 'INVERTED',
    description: 'High-contrast negative / X-ray monochrome',
    swatch: 'linear-gradient(135deg, #050508 0%, #3a3d46 46%, #d8dce4 76%, #ffffff 100%)',
    accent: '#e2e8f0',
  },
  {
    id: 5,
    key: '6',
    code: '06',
    name: 'TD Thermal',
    shortName: 'TD THERMAL',
    description: 'TouchDesigner-style false-color thermal spectrum lookup gradient',
    swatch: 'linear-gradient(135deg, #1b0a52 0%, #a810d4 35%, #ff246b 65%, #ff9d0a 86%, #d9ffc4 100%)',
    accent: '#ff6ba8',
  },
] as const;

/** Contrasting 2nd-tier (middle-finger) theme paired with each bottom theme */
export const TOP_BW_THEME_PAIR: Record<BwModeId, BwModeId> = {
  0: 5, // Cyber Emerald  -> TD Thermal
  1: 2, // Prism Noir     -> Holo Prism
  2: 3, // Holo Prism     -> Cyber Bayer 4x4
  3: 5, // Cyber Bayer    -> TD Thermal
  4: 0, // Inverted B&W   -> Cyber Emerald
  5: 4, // TD Thermal     -> Inverted B&W
};

/** Contrasting 3rd-tier (ring-finger) theme — always distinct from both tier 1 and tier 2 */
export const RING_BW_THEME_PAIR: Record<BwModeId, BwModeId> = {
  0: 2, // Cyber Emerald + TD Thermal  -> Holo Prism
  1: 5, // Prism Noir + Holo Prism     -> TD Thermal
  2: 5, // Holo Prism + Cyber Bayer    -> TD Thermal
  3: 0, // Cyber Bayer + TD Thermal    -> Cyber Emerald
  4: 5, // Inverted B&W + Cyber Emerald -> TD Thermal
  5: 3, // TD Thermal + Inverted B&W   -> Cyber Bayer 4x4
};

export interface Point2D {
  x: number;
  y: number;
}

export interface CoverTransform {
  scaleX: number;
  scaleY: number;
}

export interface HandLandmarks2D {
  /** 21 landmarks mapped to mirrored screen-normalized [0..1] coordinates (top-left origin) */
  points: Point2D[];
  handedness: string;
  /** 0..1 visual closeness of Thumb+Index pinch (used for subtle HUD/skeleton feedback) */
  pinchProgress: number;
  /** True when the middle finger is extended to anchor the 2nd stacked rectangle */
  middleExtended: boolean;
  /** True when the ring finger is extended to anchor the 3rd stacked rectangle */
  ringExtended: boolean;
}

export interface OrbEffectState {
  /** Center in screen-normalized [0..1] coords (top-left origin) */
  center: Point2D;
  /** Radius in normalized units relative to min(viewportWidth, viewportHeight) */
  radiusNorm: number;
  /** Smoothly interpolated visibility alpha [0..1] */
  alpha: number;
  /** Continuous rotation angle in radians */
  spinAngle: number;
  /** Energy/charge level [0..1.5] */
  energy: number;
}

export interface GunShooterHand {
  /** Stable slot ID (0 = left side of screen, 1 = right side of screen) */
  slot: number;
  /** Index+Middle fingertip muzzle position in screen-normalized [0..1] coords */
  muzzle: Point2D;
  /** Index+Middle knuckle breech position for casing ejection */
  breech: Point2D;
  /** Normalized 2D barrel aim vector in screen space */
  aimDir: Point2D;
  /** True while this hand is actively holding the 2-Finger Gun pose */
  isAiming: boolean;
  /** True when the thumb "hammer" is pulled down (triggers instant shot) */
  thumbPulled: boolean;
}

export interface PortalGeometry {
  /** Short live pose diagnostic label for HUD feedback */
  poseHint: string;
  /** Whether Left / Right Thumb+Index pinch color switchers are currently armed */
  pinchArmed: [boolean, boolean];
  /** Color mode step triggered by Thumb+Index pinch: -1 (left hand back), 0 (none), +1 (right hand next) */
  colorStepTriggered: -1 | 0 | 1;
  /** Screen-normalized [0..1] polygon vertices (length 0, 3, or 4), top-left origin */
  vertices: Point2D[];
  /** Active vertex count (0, 3, or 4) */
  count: number;
  /** True when the 4-point box edges are currently crossed (twisted hourglass) */
  boxCrossed: boolean;
  /** Smoothly interpolated visibility alpha [0..1] for 4-point B&W box */
  boxAlpha: number;
  /** Screen-normalized [0..1] 2nd stacked rectangle vertices [L_Idx, L_Mid, R_Mid, R_Idx] */
  topVertices: Point2D[];
  /** Active 2nd polygon vertex count (0 or 4) */
  topCount: number;
  /** Smoothly interpolated visibility alpha [0..1] for middle-finger 2nd rectangle */
  topBoxAlpha: number;
  /** Screen-normalized [0..1] 3rd stacked rectangle vertices [L_Mid, L_Ring, R_Ring, R_Mid] */
  ringVertices: Point2D[];
  /** Active 3rd polygon vertex count (0 or 4) */
  ringCount: number;
  /** Smoothly interpolated visibility alpha [0..1] for ring-finger 3rd rectangle */
  ringBoxAlpha: number;
  /** Dual Doctor Strange circular Eldritch portals (slot 0 = left hand, slot 1 = right hand) */
  strangeHands: [OrbEffectState, OrbEffectState];
  /** Naruto Rasengan chakra sphere state (2-hand gap scaled) */
  rasengan: OrbEffectState;
  /** Active 2-Finger Gun hands */
  gunShooters: GunShooterHand[];
  /** Number of hands detected in current frame (0, 1, or 2) */
  handCount: number;
  /** Mapped 21-point skeletons for 2D overlay rendering */
  hands: HandLandmarks2D[];
}

export interface ShaderOrbInput {
  center: Point2D;
  radiusPx: number;
  alpha: number;
  spin: number;
  energy: number;
}

export interface ShaderUniforms {
  time: number;
  width: number;
  height: number;
  coverScale: CoverTransform;
  /** -1 = none, 0 = 4-pt box, 1 = Dual Doctor Strange rings, 2 = Naruto Rasengan */
  shaderEffect: -1 | 0 | 1 | 2;
  poly: Point2D[];
  polyCount: number;
  portalAlpha: number;
  /** Optional 2nd stacked rectangle formed by Index + Middle fingertips */
  topPoly: Point2D[];
  topPolyCount: number;
  topPortalAlpha: number;
  topBwMode: BwModeId;
  /** Optional 3rd stacked rectangle formed by Middle + Ring fingertips */
  ringPoly: Point2D[];
  ringPolyCount: number;
  ringPortalAlpha: number;
  ringBwMode: BwModeId;
  /** Up to 2 active orbs (used by Dual Doctor Strange; Rasengan uses index 0) */
  orbs: [ShaderOrbInput, ShaderOrbInput];
  fxIntensity: number;
  bwMode: BwModeId;
  contrast: number;
  grain: number;
}

export interface StudioControls {
  studioMode: StudioMode;
  bwMode: BwModeId;
  contrast: number;
  grain: number;
  smoothing: number;
  fxIntensity: number;
  showSkeleton: boolean;
  showHud: boolean;
  invertPairing: boolean;
  frozen: boolean;
}

export interface TelemetryState {
  fps: number;
  videoWidth: number;
  videoHeight: number;
  handCount: number;
  poseHint: string;
  pinchArmed: [boolean, boolean];
  boxCrossed: boolean;
  topBoxActive: boolean;
  ringBoxActive: boolean;
  frameCount: number;
  elapsedSeconds: number;
  delegate: 'GPU' | 'CPU';
  isRecording: boolean;
  recordingSeconds: number;
}

export type AppStatus = 'idle' | 'loading' | 'running' | 'error';

export interface AppError {
  title: string;
  message: string;
  code: 'webgl2' | 'permission' | 'device' | 'mediapipe' | 'unknown';
}

/**
 * Computes exact `object-fit: cover` scale factors so WebGL2 video sampling
 * and 2D landmark/polygon projection stay pixel-aligned at any aspect ratio.
 */
export function computeCoverTransform(
  canvasWidth: number,
  canvasHeight: number,
  videoWidth: number,
  videoHeight: number,
): CoverTransform {
  if (canvasWidth <= 0 || canvasHeight <= 0 || videoWidth <= 0 || videoHeight <= 0) {
    return { scaleX: 1, scaleY: 1 };
  }
  const canvasAspect = canvasWidth / canvasHeight;
  const videoAspect = videoWidth / videoHeight;

  if (canvasAspect > videoAspect) {
    return {
      scaleX: 1,
      scaleY: canvasAspect / videoAspect,
    };
  }
  return {
    scaleX: videoAspect / canvasAspect,
    scaleY: 1,
  };
}

/**
 * Maps a raw MediaPipe normalized landmark [0..1] (unmirrored, top-left origin)
 * into horizontally mirrored screen-normalized [0..1] coordinates matching `object-fit: cover`.
 */
export function videoLandmarkToScreen(
  x: number,
  y: number,
  cover: CoverTransform,
): Point2D {
  const mirroredX = 1.0 - x;
  return {
    x: (mirroredX - 0.5) * cover.scaleX + 0.5,
    y: (y - 0.5) * cover.scaleY + 0.5,
  };
}
