import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  CoverTransform,
  GunShooterHand,
  HandLandmarks2D,
  OrbEffectState,
  Point2D,
  PortalGeometry,
  StudioMode,
  videoLandmarkToScreen,
} from '../types';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Per-slot dropout grace: longer when bridging a single flipping hand in 2-hand mode
const SINGLE_HAND_COAST_MS = 280;
const ALL_HANDS_DROPOUT_GRACE_MS = 190;
const MAX_COAST_DISPLACEMENT = 0.035;
const MIN_ONSET_CONFIRM_FRAMES = 3;
const SECOND_HAND_CONFIRM_FRAMES = 2;
const MIN_ONSET_HANDEDNESS_SCORE = 0.38;

// Thumb + Index Air-Pinch color switcher thresholds (blended 2D+3D palmScale-normalized)
const PINCH_OPEN_RATIO = 0.56;
const PINCH_TRIGGER_RATIO = 0.42;
const PINCH_MAX_3D_RATIO = 0.6;
const PINCH_RELEASE_RATIO = 0.5;
const PINCH_SIMULTANEOUS_RATIO = 0.44;
const PINCH_MIN_INDEX_WRIST_RATIO = 0.72;
const PINCH_ARM_HOLD_SEC = 0.08;
const PINCH_CONFIRM_SEC = 0.06;
const PINCH_COOLDOWN_SEC = 0.38;
const PINCH_ABSENCE_RESET_SEC = 0.18;

const LM_WRIST = 0;
const LM_THUMB_TIP = 4;
const LM_INDEX_MCP = 5;
const LM_INDEX_PIP = 6;
const LM_INDEX_TIP = 8;
const LM_MIDDLE_MCP = 9;
const LM_MIDDLE_PIP = 10;
const LM_MIDDLE_TIP = 12;
const LM_RING_MCP = 13;
const LM_RING_PIP = 14;
const LM_RING_TIP = 16;
const LM_PINKY_MCP = 17;
const LM_PINKY_PIP = 18;
const LM_PINKY_TIP = 20;

const PALM_INDICES = [
  LM_WRIST,
  LM_INDEX_MCP,
  LM_MIDDLE_MCP,
  LM_RING_MCP,
  LM_PINKY_MCP,
] as const;

const FINGERTIP_INDICES = [
  LM_THUMB_TIP,
  LM_INDEX_TIP,
  LM_MIDDLE_TIP,
  LM_RING_TIP,
  LM_PINKY_TIP,
] as const;

interface Point3D {
  x: number;
  y: number;
  z: number;
}

interface FingerMetrics {
  isFingerGun: boolean;
  thumbPulled: boolean;
  /** True when the middle finger is clearly extended (onset for 2nd stacked rectangle) */
  middleExtended: boolean;
  /** Relaxed hold threshold for middle finger extension during hand flips/turns */
  middleSoftExtended: boolean;
  /** True when the ring finger is clearly extended (onset for 3rd stacked rectangle) */
  ringExtended: boolean;
  /** Relaxed hold threshold for ring finger extension during hand flips/turns */
  ringSoftExtended: boolean;
  /** 3D/2D blended distance between Thumb Tip and Index Tip divided by palmScale */
  pinchRatio: number;
  /** Pure 3D world distance between Thumb Tip and Index Tip divided by palmScale */
  pinchRatio3D: number;
  /** 3D distance from Wrist to Index Tip divided by palmScale (guards against closed fists) */
  indexFromWristRatio: number;
}

interface RawHand {
  landmarks: Point2D[];
  handedness: string;
  handednessScore: number;
  mirroredWristX: number;
  palmCenter: Point2D;
  palmScale2D: number;
  openness: number;
  /** Positive (+0.4..+1.0) = PALM facing forward; Negative = BACK of hand facing forward */
  palmFrontScore: number;
  fingers: FingerMetrics;
}

interface TrackedHandSlot {
  hand: RawHand;
  /** Glitch-suppressed, lightly smoothed 21-point landmarks in video normalized coords [0..1] */
  smoothedLandmarks: Point2D[];
  /** Estimated palm velocity in video normalized coords / second */
  palmVelocity: Point2D;
  /** Accumulated displacement applied while coasting across brief edge-on dropouts */
  coastOffset: Point2D;
  /** Timestamp (ms) of the last real MediaPipe detection matched to this slot */
  lastSeenMs: number;
  /** Consecutive camera frames matched to this slot */
  confirmFrames: number;
  /** True once confirmed (suppresses 1-2 frame phantom onset glitches) */
  confirmed: boolean;
  /** True while holding steady across a brief edge-on/flip dropout */
  coasting: boolean;
  /** Hysteresis-held finger states so stacked boxes don't flicker mid-flip */
  middleExtendedHeld: boolean;
  ringExtendedHeld: boolean;
}

interface StrangeSlotInternal {
  centerVideo: Point2D;
  hasCenter: boolean;
  radiusNorm: number;
  alpha: number;
  spinAngle: number;
  energy: number;
}

export interface TrackerUpdateOptions {
  studioMode: StudioMode;
  smoothing: number;
  invertPairing: boolean;
  dt: number;
  viewportWidth: number;
  viewportHeight: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

function dist3D(a: Point3D, b: Point3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function distAspect(a: Point2D, b: Point2D, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

/**
 * Velocity-adaptive exponential smoothing (One-Euro inspired):
 * stays silky smooth when hands are steady, then automatically ramps up
 * responsiveness during fast spins, turns, and wrist flips so box corners
 * stay tightly locked to the fingertips.
 */
function adaptiveLerp(
  prev: Point2D,
  next: Point2D,
  lerpBase: number,
  dt: number,
): void {
  if (lerpBase >= 0.999) {
    prev.x = next.x;
    prev.y = next.y;
    return;
  }
  const dist = Math.hypot(next.x - prev.x, next.y - prev.y);
  const speed = dist / Math.max(dt, 0.008);
  const speedFactor = clamp((speed - 0.15) / 1.4, 0, 1);
  const maxBoost = clamp(lerpBase * 1.8, 0.15, 0.78);
  const effectiveBase = clamp(
    lerpBase + (1.0 - lerpBase) * speedFactor * maxBoost,
    0.05,
    0.96,
  );
  const alpha = 1.0 - Math.pow(1.0 - effectiveBase, dt * 60);
  prev.x += (next.x - prev.x) * alpha;
  prev.y += (next.y - prev.y) * alpha;
}

function computePalmCenter2D(lm: Point2D[]): Point2D {
  let x = 0;
  let y = 0;
  for (const idx of PALM_INDICES) {
    x += lm[idx].x;
    y += lm[idx].y;
  }
  return { x: x / PALM_INDICES.length, y: y / PALM_INDICES.length };
}

function computePalmCenter3D(w: Point3D[]): Point3D {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const idx of PALM_INDICES) {
    x += w[idx].x;
    y += w[idx].y;
    z += w[idx].z;
  }
  return { x: x / PALM_INDICES.length, y: y / PALM_INDICES.length, z: z / PALM_INDICES.length };
}

function computeHandOpenness3D(w: Point3D[]): number {
  const palm = computePalmCenter3D(w);
  const palmScale = Math.max(dist3D(w[LM_WRIST], w[LM_MIDDLE_MCP]), 0.005);
  let tipSum = 0;
  for (const idx of FINGERTIP_INDICES) {
    tipSum += dist3D(palm, w[idx]);
  }
  const avgTipRatio = tipSum / FINGERTIP_INDICES.length / palmScale;
  return clamp((avgTipRatio - 0.7) / 0.78, 0, 1);
}

/**
 * Signed 3D palm-facing score calibrated to MediaPipe HandLandmarker worldLandmarks:
 * Positive = PALM facing camera, Negative = BACK of hand facing camera.
 */
function computePalmFrontScore(w: Point3D[], handedness: string): number {
  const wrist = w[LM_WRIST];
  const idx = w[LM_INDEX_MCP];
  const pnk = w[LM_PINKY_MCP];

  const v1x = idx.x - wrist.x;
  const v1y = idx.y - wrist.y;
  const v1z = idx.z - wrist.z;

  const v2x = pnk.x - wrist.x;
  const v2y = pnk.y - wrist.y;
  const v2z = pnk.z - wrist.z;

  const nx = v1y * v2z - v1z * v2y;
  const ny = v1z * v2x - v1x * v2z;
  const nz = v1x * v2y - v1y * v2x;

  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return 0;

  const signedNz = nz / len;
  return handedness === 'Right' ? -signedNz : signedNz;
}

/**
 * Two-tier anatomical & geometric sanity filter:
 * - New detections (isContinuation = false) use stricter anti-face/phantom thresholds.
 * - Already-tracked hands (isContinuation = true) relax handedness & foreshortening
 *   checks so edge-on profiles, back-of-hand flips, and fast spins never drop out.
 */
function isPlausibleRealHand(
  lm2D: Point2D[],
  w3D: Point3D[],
  handednessScore: number,
  hasWorldLandmarks: boolean,
  isContinuation: boolean,
): boolean {
  // MediaPipe handedness confidence drops or flips during edge-on/back-of-hand turns,
  // so never reject an already-tracked hand on handedness score alone.
  if (!isContinuation && handednessScore < MIN_ONSET_HANDEDNESS_SCORE) {
    return false;
  }

  // 1. Check 2D bounding box isn't absurdly tiny (noise) or full-frame (hallucination)
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (let i = 0; i < 21; i++) {
    const p = lm2D[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const span2D = Math.max(maxX - minX, maxY - minY);
  const minSpan = isContinuation ? 0.035 : 0.055;
  const maxSpan = isContinuation ? 0.96 : 0.92;
  if (span2D < minSpan || span2D > maxSpan) {
    return false;
  }

  // 2. Check 3D anatomical palm proportions in worldLandmarks (in meters)
  if (hasWorldLandmarks) {
    const palmLen = dist3D(w3D[LM_WRIST], w3D[LM_MIDDLE_MCP]);
    const knuckleSpan = dist3D(w3D[LM_INDEX_MCP], w3D[LM_PINKY_MCP]);
    const minPalmLen = isContinuation ? 0.02 : 0.03;
    const maxPalmLen = isContinuation ? 0.22 : 0.18;
    if (palmLen < minPalmLen || palmLen > maxPalmLen) {
      return false;
    }
    const palmAspect = knuckleSpan / palmLen;
    const minAspect = isContinuation ? 0.18 : 0.28;
    const maxAspect = isContinuation ? 1.85 : 1.55;
    if (palmAspect < minAspect || palmAspect > maxAspect) {
      return false;
    }
  }

  return true;
}

function analyzeFingers(w: Point3D[], lm2D: Point2D[], videoAspect: number): FingerMetrics {
  const wrist = w[LM_WRIST];
  const palmScale = Math.max(dist3D(wrist, w[LM_MIDDLE_MCP]), 0.005);

  const dIndex = dist3D(wrist, w[LM_INDEX_TIP]);
  const dIndexPip = Math.max(dist3D(wrist, w[LM_INDEX_PIP]), 1e-5);
  const dMiddle = dist3D(wrist, w[LM_MIDDLE_TIP]);
  const dMiddlePip = Math.max(dist3D(wrist, w[LM_MIDDLE_PIP]), 1e-5);
  const dRing = dist3D(wrist, w[LM_RING_TIP]);
  const dRingPip = Math.max(dist3D(wrist, w[LM_RING_PIP]), 1e-5);
  const dPinky = dist3D(wrist, w[LM_PINKY_TIP]);
  const dPinkyPip = Math.max(dist3D(wrist, w[LM_PINKY_PIP]), 1e-5);

  const indexExtended = dIndex > dIndexPip * 1.05 && dIndex > palmScale * 1.18;
  const middleExtended = dMiddle > dMiddlePip * 1.03 && dMiddle > palmScale * 1.15;
  const middleSoftExtended = dMiddle > dMiddlePip * 0.96 && dMiddle > palmScale * 1.02;
  const ringExtended = dRing > dRingPip * 1.03 && dRing > palmScale * 1.12;
  const ringSoftExtended = dRing > dRingPip * 0.96 && dRing > palmScale * 1.0;
  const ringCurled = dRing < dRingPip * 1.12 || dRing < palmScale * 1.22;
  const pinkyCurled = dPinky < dPinkyPip * 1.12 || dPinky < palmScale * 1.1;

  const barrelTipGap = dist3D(w[LM_INDEX_TIP], w[LM_MIDDLE_TIP]) / palmScale;
  const isFingerGun =
    indexExtended &&
    dMiddle > dMiddlePip * 1.05 &&
    dMiddle > palmScale * 1.2 &&
    barrelTipGap < 0.9 &&
    ringCurled &&
    pinkyCurled;

  const thumbToIndexMcp = dist3D(w[LM_THUMB_TIP], w[LM_INDEX_MCP]) / palmScale;
  const thumbPulled = thumbToIndexMcp < 0.78;

  // Blend aspect-corrected 2D image distance with 3D world distance:
  // eliminates monocular Z-jitter when fingertips touch/occlude while keeping
  // pure 3D pinchRatio3D available to reject edge-on 2D overlaps during hand flips.
  const pinchRatio3D = dist3D(w[LM_THUMB_TIP], w[LM_INDEX_TIP]) / palmScale;
  const palmScale2D = Math.max(
    Math.hypot(
      (lm2D[LM_WRIST].x - lm2D[LM_MIDDLE_MCP].x) * videoAspect,
      lm2D[LM_WRIST].y - lm2D[LM_MIDDLE_MCP].y,
    ),
    0.02,
  );
  const pinchRatio2D =
    Math.hypot(
      (lm2D[LM_THUMB_TIP].x - lm2D[LM_INDEX_TIP].x) * videoAspect,
      lm2D[LM_THUMB_TIP].y - lm2D[LM_INDEX_TIP].y,
    ) / palmScale2D;
  const pinchRatio = pinchRatio2D * 0.65 + pinchRatio3D * 0.35;
  const indexFromWristRatio = dIndex / palmScale;

  return {
    isFingerGun,
    thumbPulled,
    middleExtended,
    middleSoftExtended,
    ringExtended,
    ringSoftExtended,
    pinchRatio,
    pinchRatio3D,
    indexFromWristRatio,
  };
}

function orderClockwise(points: Point2D[]): Point2D[] {
  if (points.length < 3) return points;
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;
  return [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
}

/**
 * Exact 2D segment intersection check to detect when the user flips a hand
 * and twists the 4-point box into a crossed hourglass/bowtie shape.
 */
function segmentsCross(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const cross = (p: Point2D, q: Point2D, r: Point2D) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);

  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function createEmptyStrangeSlot(defaultX: number): StrangeSlotInternal {
  return {
    centerVideo: { x: defaultX, y: 0.5 },
    hasCenter: false,
    radiusNorm: 0,
    alpha: 0,
    spinAngle: defaultX * 3,
    energy: 0,
  };
}

export class HandTrackerEngine {
  private landmarker: HandLandmarker | null = null;
  private activeDelegate: 'GPU' | 'CPU' = 'GPU';
  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private lastVideoAspect = 16 / 9;

  // Persistent 2-slot temporal hand tracker: preserves hand identity across 360° spins/turns
  // and bridges brief single-hand edge-on flip dropouts without collapsing 4-pt rectangles.
  private slots: [TrackedHandSlot | null, TrackedHandSlot | null] = [null, null];
  private poseHint = 'SHOW HANDS';

  // 4-point B&W box state (anatomical smoothed points: [A_Thumb, A_Index, B_Thumb, B_Index])
  private smoothedVideoVertices: Point2D[] = [];
  private activePolyCount = 0;
  private boxAlpha = 0;

  // 2nd stacked rectangle formed by Index + Middle fingertips ([A_Middle, B_Middle] welded to [A_Index, B_Index])
  private smoothedMiddleVertices: Point2D[] = [];
  private topBoxAlpha = 0;

  // 3rd stacked rectangle formed by Middle + Ring fingertips ([A_Ring, B_Ring] welded to [A_Middle, B_Middle])
  private smoothedRingVertices: Point2D[] = [];
  private ringBoxAlpha = 0;

  // Dual Doctor Strange slots (slot 0 = left hand, slot 1 = right hand)
  private strangeSlots: [StrangeSlotInternal, StrangeSlotInternal] = [
    createEmptyStrangeSlot(0.35),
    createEmptyStrangeSlot(0.65),
  ];

  // Naruto Rasengan 2-hand gap-scaled state
  private rasenganCenterVideo: Point2D = { x: 0.5, y: 0.5 };
  private rasenganHasCenter = false;
  private rasenganRadiusNorm = 0;
  private rasenganAlpha = 0;
  private rasenganSpinAngle = 0;
  private rasenganEnergy = 0;
  private prevRasenganGap = 0;

  // Thumb + Index Air-Pinch color mode switcher: Left = Back (-1), Right = Next (+1)
  private pinchArmed: [boolean, boolean] = [false, false];
  private pinchArmTimer: [number, number] = [0, 0];
  private pinchAbsenceTimer: [number, number] = [0, 0];
  private pinchCooldown = 0;
  private pendingPinchSlot: 0 | 1 | null = null;
  private pendingPinchTimer = 0;
  private colorStepThisFrame: -1 | 0 | 1 = 0;
  private lastSingleHandSlot: 0 | 1 | null = null;

  public get delegate(): 'GPU' | 'CPU' {
    return this.activeDelegate;
  }

  public async initialize(): Promise<'GPU' | 'CPU'> {
    this.dispose();

    const vision = await FilesetResolver.forVisionTasks(WASM_URL);

    // Lower presence & tracking thresholds let MediaPipe's ROI tracker hold lock
    // continuously through edge-on 90° profiles, back-of-hand flips, and fast spins,
    // while our two-tier plausibility & onset-confirmation filter blocks phantom face hits.
    const commonOptions = {
      runningMode: 'VIDEO' as const,
      numHands: 2,
      minHandDetectionConfidence: 0.42,
      minHandPresenceConfidence: 0.25,
      minTrackingConfidence: 0.22,
    };

    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'GPU',
        },
        ...commonOptions,
      });
      this.activeDelegate = 'GPU';
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'CPU',
        },
        ...commonOptions,
      });
      this.activeDelegate = 'CPU';
    }

    this.lastVideoTime = -1;
    this.lastTimestampMs = 0;
    return this.activeDelegate;
  }

  private getConfirmedSlots(): Array<{ slot: 0 | 1; state: TrackedHandSlot }> {
    const out: Array<{ slot: 0 | 1; state: TrackedHandSlot }> = [];
    if (this.slots[0]?.confirmed) out.push({ slot: 0, state: this.slots[0] });
    if (this.slots[1]?.confirmed) out.push({ slot: 1, state: this.slots[1] });
    return out;
  }

  private isNearAnyTrackedSlot(palmCenter: Point2D, videoAspect: number): boolean {
    for (const s of [0, 1] as const) {
      const slot = this.slots[s];
      if (!slot) continue;
      if (distAspect(palmCenter, slot.hand.palmCenter, videoAspect) < 0.38) {
        return true;
      }
    }
    return false;
  }

  private deduplicateHands(extracted: RawHand[], videoAspect: number): RawHand[] {
    if (extracted.length < 2) return extracted;
    const a = extracted[0];
    const b = extracted[1];
    const refScale = Math.max(a.palmScale2D, b.palmScale2D, 0.04);
    const palmDist = distAspect(a.palmCenter, b.palmCenter, videoAspect);
    const wristDist = distAspect(a.landmarks[LM_WRIST], b.landmarks[LM_WRIST], videoAspect);

    let tipDistSum = 0;
    for (const idx of FINGERTIP_INDICES) {
      tipDistSum += distAspect(a.landmarks[idx], b.landmarks[idx], videoAspect);
    }
    const avgTipDist = tipDistSum / FINGERTIP_INDICES.length;

    // Require palm, wrist, AND fingertips to overlap before pruning so two real hands
    // spinning close past each other are never merged into one.
    if (
      palmDist < refScale * 0.52 &&
      wristDist < refScale * 0.52 &&
      avgTipDist < refScale * 0.72
    ) {
      return a.handednessScore >= b.handednessScore ? [a] : [b];
    }
    return extracted;
  }

  private slotMatchCost(
    det: RawHand,
    slot: TrackedHandSlot,
    nowMs: number,
    videoAspect: number,
  ): number {
    const dtPred = clamp((nowMs - slot.lastSeenMs) / 1000, 0, 0.07);
    const predPalm: Point2D = {
      x: slot.hand.palmCenter.x + slot.palmVelocity.x * dtPred,
      y: slot.hand.palmCenter.y + slot.palmVelocity.y * dtPred,
    };
    const palmCost = distAspect(det.palmCenter, predPalm, videoAspect);
    const wristCost = distAspect(
      det.landmarks[LM_WRIST],
      slot.smoothedLandmarks[LM_WRIST],
      videoAspect,
    );
    const anchorA: Point2D = {
      x: (det.landmarks[LM_THUMB_TIP].x + det.landmarks[LM_INDEX_TIP].x) * 0.5,
      y: (det.landmarks[LM_THUMB_TIP].y + det.landmarks[LM_INDEX_TIP].y) * 0.5,
    };
    const anchorB: Point2D = {
      x: (slot.smoothedLandmarks[LM_THUMB_TIP].x + slot.smoothedLandmarks[LM_INDEX_TIP].x) * 0.5,
      y: (slot.smoothedLandmarks[LM_THUMB_TIP].y + slot.smoothedLandmarks[LM_INDEX_TIP].y) * 0.5,
    };
    const anchorCost = distAspect(anchorA, anchorB, videoAspect);
    return palmCost * 0.6 + wristCost * 0.25 + anchorCost * 0.15;
  }

  private updateSlotFromDetection(
    slotIdx: 0 | 1,
    det: RawHand,
    nowMs: number,
    videoAspect: number,
    smoothing: number,
    requiredConfirmFrames: number,
  ): void {
    const prev = this.slots[slotIdx];
    if (!prev) {
      this.slots[slotIdx] = {
        hand: det,
        smoothedLandmarks: det.landmarks.map((pt) => ({ x: pt.x, y: pt.y })),
        palmVelocity: { x: 0, y: 0 },
        coastOffset: { x: 0, y: 0 },
        lastSeenMs: nowMs,
        confirmFrames: 1,
        confirmed: requiredConfirmFrames <= 1,
        coasting: false,
        middleExtendedHeld: det.fingers.middleExtended,
        ringExtendedHeld: det.fingers.ringExtended,
      };
      return;
    }

    const frameDt = clamp((nowMs - prev.lastSeenMs) / 1000, 0.004, 0.16);
    const wasCoasting = prev.coasting;

    // Estimate damped palm velocity (reset on coast recovery to prevent slingshot)
    let nextVx = 0;
    let nextVy = 0;
    if (!wasCoasting && frameDt < 0.1) {
      const rawVx = (det.palmCenter.x - prev.hand.palmCenter.x) / frameDt;
      const rawVy = (det.palmCenter.y - prev.hand.palmCenter.y) / frameDt;
      const spd = Math.hypot(rawVx, rawVy);
      const maxSpd = 2.2;
      const scale = spd > maxSpd ? maxSpd / spd : 1;
      nextVx = prev.palmVelocity.x * 0.55 + rawVx * scale * 0.45;
      nextVy = prev.palmVelocity.y * 0.55 + rawVy * scale * 0.45;
    }

    // Lightly smooth 21 landmarks with velocity-adaptive alpha + 1-frame outlier dampener
    // so edge-on single-frame MediaPipe spikes don't glitch the wireframe or rectangle.
    const palmDelta = distAspect(det.palmCenter, prev.hand.palmCenter, videoAspect);
    const refPalmScale = Math.max(det.palmScale2D, prev.hand.palmScale2D, 0.04);
    const bypassSmoothing = smoothing >= 0.999;

    const nextSmoothed: Point2D[] = new Array(21);
    for (let i = 0; i < 21; i++) {
      const prevPt = prev.smoothedLandmarks[i];
      const targetPt = det.landmarks[i];
      if (bypassSmoothing) {
        nextSmoothed[i] = { x: targetPt.x, y: targetPt.y };
        continue;
      }

      const ptDelta = distAspect(targetPt, prevPt, videoAspect);
      const isSingleFrameOutlier =
        !wasCoasting &&
        frameDt < 0.08 &&
        palmDelta < refPalmScale * 0.45 &&
        ptDelta > Math.max(0.16, refPalmScale * 1.55);

      let alpha: number;
      if (isSingleFrameOutlier) {
        alpha = 0.22;
      } else {
        const speed = ptDelta / frameDt;
        const speedFactor = clamp((speed - 0.12) / 1.25, 0, 1);
        alpha = 0.65 + speedFactor * 0.31;
      }

      nextSmoothed[i] = {
        x: prevPt.x + (targetPt.x - prevPt.x) * alpha,
        y: prevPt.y + (targetPt.y - prevPt.y) * alpha,
      };
    }

    const nextConfirmFrames = Math.min(prev.confirmFrames + 1, MIN_ONSET_CONFIRM_FRAMES);
    const nextConfirmed = prev.confirmed || nextConfirmFrames >= requiredConfirmFrames;

    // Hysteresis on middle & ring extension keeps stacked boxes steady while turning hands
    const middleExtendedHeld = prev.middleExtendedHeld
      ? det.fingers.middleSoftExtended
      : det.fingers.middleExtended;
    const ringExtendedHeld = prev.ringExtendedHeld
      ? det.fingers.ringSoftExtended
      : det.fingers.ringExtended;

    this.slots[slotIdx] = {
      hand: det,
      smoothedLandmarks: nextSmoothed,
      palmVelocity: { x: nextVx, y: nextVy },
      coastOffset: { x: 0, y: 0 },
      lastSeenMs: nowMs,
      confirmFrames: nextConfirmFrames,
      confirmed: nextConfirmed,
      coasting: false,
      middleExtendedHeld,
      ringExtendedHeld,
    };
  }

  private markSlotMissed(slotIdx: 0 | 1): void {
    const slot = this.slots[slotIdx];
    if (!slot) return;
    if (!slot.confirmed) {
      // Never coast unconfirmed onset detections (strict anti-phantom protection)
      this.slots[slotIdx] = null;
      return;
    }
    slot.coasting = true;
  }

  private ingestDetections(
    extracted: RawHand[],
    nowMs: number,
    videoAspect: number,
    smoothing: number,
  ): void {
    const hadAnyConfirmed = Boolean(this.slots[0]?.confirmed || this.slots[1]?.confirmed);
    const reqConfirm = hadAnyConfirmed ? SECOND_HAND_CONFIRM_FRAMES : MIN_ONSET_CONFIRM_FRAMES;

    if (extracted.length === 0) {
      this.markSlotMissed(0);
      this.markSlotMissed(1);
      return;
    }

    const s0 = this.slots[0];
    const s1 = this.slots[1];

    if (extracted.length >= 2) {
      const d0 = extracted[0];
      const d1 = extracted[1];

      if (s0 && s1) {
        // Optimal 2x2 temporal matching: preserves hand identity through full 360° spins
        // and horizontal wrist crossings without ever swapping left/right corners!
        const directCost =
          this.slotMatchCost(d0, s0, nowMs, videoAspect) +
          this.slotMatchCost(d1, s1, nowMs, videoAspect);
        const swappedCost =
          this.slotMatchCost(d0, s1, nowMs, videoAspect) +
          this.slotMatchCost(d1, s0, nowMs, videoAspect);

        if (directCost <= swappedCost) {
          this.updateSlotFromDetection(0, d0, nowMs, videoAspect, smoothing, reqConfirm);
          this.updateSlotFromDetection(1, d1, nowMs, videoAspect, smoothing, reqConfirm);
        } else {
          this.updateSlotFromDetection(0, d1, nowMs, videoAspect, smoothing, reqConfirm);
          this.updateSlotFromDetection(1, d0, nowMs, videoAspect, smoothing, reqConfirm);
        }
      } else if (s0 && !s1) {
        const c0 = this.slotMatchCost(d0, s0, nowMs, videoAspect);
        const c1 = this.slotMatchCost(d1, s0, nowMs, videoAspect);
        if (c0 <= c1) {
          this.updateSlotFromDetection(0, d0, nowMs, videoAspect, smoothing, reqConfirm);
          this.updateSlotFromDetection(1, d1, nowMs, videoAspect, smoothing, reqConfirm);
        } else {
          this.updateSlotFromDetection(0, d1, nowMs, videoAspect, smoothing, reqConfirm);
          this.updateSlotFromDetection(1, d0, nowMs, videoAspect, smoothing, reqConfirm);
        }
      } else if (!s0 && s1) {
        const c0 = this.slotMatchCost(d0, s1, nowMs, videoAspect);
        const c1 = this.slotMatchCost(d1, s1, nowMs, videoAspect);
        if (c0 <= c1) {
          this.updateSlotFromDetection(1, d0, nowMs, videoAspect, smoothing, reqConfirm);
          this.updateSlotFromDetection(0, d1, nowMs, videoAspect, smoothing, reqConfirm);
        } else {
          this.updateSlotFromDetection(1, d1, nowMs, videoAspect, smoothing, reqConfirm);
          this.updateSlotFromDetection(0, d0, nowMs, videoAspect, smoothing, reqConfirm);
        }
      } else {
        // Fresh 2-hand acquisition: initialize slot 0 = leftmost, slot 1 = rightmost
        const [leftHand, rightHand] =
          d0.mirroredWristX <= d1.mirroredWristX ? [d0, d1] : [d1, d0];
        this.updateSlotFromDetection(0, leftHand, nowMs, videoAspect, smoothing, reqConfirm);
        this.updateSlotFromDetection(1, rightHand, nowMs, videoAspect, smoothing, reqConfirm);
      }
      return;
    }

    // Single detection case
    const d0 = extracted[0];
    if (s0 && s1) {
      const c0 = this.slotMatchCost(d0, s0, nowMs, videoAspect);
      const c1 = this.slotMatchCost(d0, s1, nowMs, videoAspect);
      if (c0 <= c1) {
        this.updateSlotFromDetection(0, d0, nowMs, videoAspect, smoothing, reqConfirm);
        this.markSlotMissed(1);
      } else {
        this.updateSlotFromDetection(1, d0, nowMs, videoAspect, smoothing, reqConfirm);
        this.markSlotMissed(0);
      }
    } else if (s0) {
      const dist = this.slotMatchCost(d0, s0, nowMs, videoAspect);
      if (dist < 0.34 || !s0.confirmed) {
        this.updateSlotFromDetection(0, d0, nowMs, videoAspect, smoothing, reqConfirm);
      } else {
        // Hand appeared on opposite side while slot 0 disappeared -> place in slot 1, coast slot 0 briefly
        this.markSlotMissed(0);
        this.updateSlotFromDetection(1, d0, nowMs, videoAspect, smoothing, reqConfirm);
      }
    } else if (s1) {
      const dist = this.slotMatchCost(d0, s1, nowMs, videoAspect);
      if (dist < 0.34 || !s1.confirmed) {
        this.updateSlotFromDetection(1, d0, nowMs, videoAspect, smoothing, reqConfirm);
      } else {
        this.markSlotMissed(1);
        this.updateSlotFromDetection(0, d0, nowMs, videoAspect, smoothing, reqConfirm);
      }
    } else {
      const targetSlot: 0 | 1 = d0.mirroredWristX < 0.5 ? 0 : 1;
      this.updateSlotFromDetection(targetSlot, d0, nowMs, videoAspect, smoothing, reqConfirm);
    }
  }

  private advanceCoastingSlots(nowMs: number, dt: number): void {
    const hasLiveConfirmed =
      Boolean(this.slots[0]?.confirmed && !this.slots[0]?.coasting) ||
      Boolean(this.slots[1]?.confirmed && !this.slots[1]?.coasting);
    const graceMs = hasLiveConfirmed ? SINGLE_HAND_COAST_MS : ALL_HANDS_DROPOUT_GRACE_MS;

    for (const s of [0, 1] as const) {
      const slot = this.slots[s];
      if (!slot || !slot.coasting) continue;

      if (!slot.confirmed) {
        this.slots[s] = null;
        continue;
      }

      const elapsedMs = nowMs - slot.lastSeenMs;
      if (elapsedMs > graceMs) {
        this.slots[s] = null;
        continue;
      }

      // Gently coast with heavily damped velocity (clamped to MAX_COAST_DISPLACEMENT)
      // so a flipping hand bridges edge-on frames seamlessly without ever flying off.
      const decay = Math.exp(-(elapsedMs / 1000) * 14);
      let stepX = slot.palmVelocity.x * dt * decay;
      let stepY = slot.palmVelocity.y * dt * decay;

      const nextOffX = slot.coastOffset.x + stepX;
      const nextOffY = slot.coastOffset.y + stepY;
      const nextOffLen = Math.hypot(nextOffX, nextOffY);
      if (nextOffLen > MAX_COAST_DISPLACEMENT) {
        const clampedX = (nextOffX / nextOffLen) * MAX_COAST_DISPLACEMENT;
        const clampedY = (nextOffY / nextOffLen) * MAX_COAST_DISPLACEMENT;
        stepX = clampedX - slot.coastOffset.x;
        stepY = clampedY - slot.coastOffset.y;
      }

      if (Math.abs(stepX) > 1e-6 || Math.abs(stepY) > 1e-6) {
        slot.coastOffset.x += stepX;
        slot.coastOffset.y += stepY;
        slot.hand.palmCenter.x = clamp(slot.hand.palmCenter.x + stepX, -0.15, 1.15);
        slot.hand.palmCenter.y = clamp(slot.hand.palmCenter.y + stepY, -0.15, 1.15);
        for (let i = 0; i < 21; i++) {
          const p = slot.smoothedLandmarks[i];
          p.x = clamp(p.x + stepX, -0.15, 1.15);
          p.y = clamp(p.y + stepY, -0.15, 1.15);
        }
        slot.hand.mirroredWristX = 1.0 - slot.smoothedLandmarks[LM_WRIST].x;
      }
    }
  }

  public update(
    video: HTMLVideoElement,
    nowMs: number,
    cover: CoverTransform,
    options: TrackerUpdateOptions,
  ): PortalGeometry {
    const dt = clamp(options.dt, 0.001, 0.1);

    if (
      this.landmarker &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      video.currentTime !== this.lastVideoTime
    ) {
      this.lastVideoTime = video.currentTime;
      const safeTimestamp = Math.max(nowMs, this.lastTimestampMs + 1);
      this.lastTimestampMs = safeTimestamp;

      const videoAspect = video.videoWidth / Math.max(video.videoHeight, 1);
      this.lastVideoAspect = videoAspect;

      const result = this.landmarker.detectForVideo(video, safeTimestamp);
      const extracted: RawHand[] = [];

      if (result.landmarks && result.landmarks.length > 0) {
        for (let i = 0; i < Math.min(result.landmarks.length, 2); i++) {
          const lm = result.landmarks[i];
          if (lm.length < 21) continue;

          const hasWorld = Boolean(
            result.worldLandmarks && result.worldLandmarks[i]?.length >= 21,
          );
          const world = hasWorld ? result.worldLandmarks[i] : lm;

          const points2D = lm.map((pt) => ({ x: pt.x, y: pt.y }));
          const points3D: Point3D[] = world.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z }));

          const handednessEntry = result.handednesses?.[i]?.[0];
          const handedness = handednessEntry?.categoryName ?? `Hand ${i + 1}`;
          const handednessScore = handednessEntry?.score ?? 0;

          const palmCenter = computePalmCenter2D(points2D);
          const isContinuation = this.isNearAnyTrackedSlot(palmCenter, videoAspect);

          if (
            !isPlausibleRealHand(
              points2D,
              points3D,
              handednessScore,
              hasWorld,
              isContinuation,
            )
          ) {
            continue;
          }

          const palmScale2D = Math.max(
            distAspect(points2D[LM_WRIST], points2D[LM_MIDDLE_MCP], videoAspect),
            0.02,
          );
          const openness = computeHandOpenness3D(points3D);
          const palmFrontScore = computePalmFrontScore(points3D, handedness);
          const fingers = analyzeFingers(points3D, points2D, videoAspect);

          extracted.push({
            landmarks: points2D,
            handedness,
            handednessScore,
            mirroredWristX: 1.0 - lm[LM_WRIST].x,
            palmCenter,
            palmScale2D,
            openness,
            palmFrontScore,
            fingers,
          });
        }
      }

      const deduped = this.deduplicateHands(extracted, this.lastVideoAspect);
      this.ingestDetections(deduped, nowMs, this.lastVideoAspect, options.smoothing);
    }

    this.advanceCoastingSlots(nowMs, dt);

    const lerpBase = clamp(options.smoothing, 0.05, 1.0);
    const lerpAlpha = lerpBase >= 0.999 ? 1.0 : 1.0 - Math.pow(1.0 - lerpBase, dt * 60);

    // Update Thumb + Index Air-Pinch color mode gesture (Right hand = Next, Left hand = Back)
    this.updatePinchSwitchGesture(dt, options.studioMode);

    // Strictly update ONLY the selected studio mode (zero cross-mode conflicts!)
    const mode = options.studioMode;
    this.updateBoxChannel(mode === 'box', dt, lerpBase);
    this.updateDualStrangeChannels(
      mode === 'strange',
      dt,
      lerpAlpha,
      cover,
      options.viewportWidth,
      options.viewportHeight,
    );
    this.updateRasenganChannel(
      mode === 'rasengan',
      dt,
      lerpAlpha,
      cover,
      options.viewportWidth,
      options.viewportHeight,
    );

    this.updatePoseHint(mode);

    return this.buildGeometry(cover, options.invertPairing, mode);
  }

  private updatePinchSwitchGesture(dt: number, mode: StudioMode): void {
    this.colorStepThisFrame = 0;
    this.pinchCooldown = Math.max(0, this.pinchCooldown - dt);

    // Active in shader-portal modes (4-Pt Box & Dual Doctor Strange)
    if (mode !== 'box' && mode !== 'strange') {
      this.pinchArmed = [false, false];
      this.pinchArmTimer = [0, 0];
      this.pinchAbsenceTimer = [0, 0];
      this.pendingPinchSlot = null;
      this.pendingPinchTimer = 0;
      return;
    }

    const slotStates: [TrackedHandSlot | null, TrackedHandSlot | null] = [null, null];
    for (const { slot, state } of this.assignHandSlots()) {
      // Ignore coasting hands so brief edge-on flips never ghost-trigger a pinch
      if (!state.coasting) {
        slotStates[slot] = state;
      }
    }

    const isValidPinch = (st: TrackedHandSlot | null, threshold: number): boolean =>
      !!st &&
      st.hand.fingers.pinchRatio < threshold &&
      st.hand.fingers.pinchRatio3D < PINCH_MAX_3D_RATIO &&
      st.hand.fingers.indexFromWristRatio >= PINCH_MIN_INDEX_WRIST_RATIO;

    const cancelBothPinches = () => {
      this.pendingPinchSlot = null;
      this.pendingPinchTimer = 0;
      this.pinchArmed = [false, false];
      this.pinchArmTimer = [0, 0];
      this.pinchCooldown = 0.35;
    };

    const firePinchStep = (slot: 0 | 1) => {
      // Right hand (slot 1) -> Next (+1), Left hand (slot 0) -> Back (-1)
      this.colorStepThisFrame = slot === 1 ? 1 : -1;
      this.pendingPinchSlot = null;
      this.pendingPinchTimer = 0;
      this.pinchArmed[slot] = false;
      this.pinchArmTimer[slot] = 0;
      this.pinchCooldown = PINCH_COOLDOWN_SEC;

      // Disarm the other hand if it is not clearly open so it cannot ghost-fire after cooldown
      const other: 0 | 1 = slot === 0 ? 1 : 0;
      const otherState = slotStates[other];
      if (!otherState || otherState.hand.fingers.pinchRatio <= PINCH_OPEN_RATIO) {
        this.pinchArmed[other] = false;
        this.pinchArmTimer[other] = 0;
      }
    };

    // 1. Update per-hand arming state with brief dropout grace
    for (const s of [0, 1] as const) {
      const st = slotStates[s];
      if (!st) {
        this.pinchAbsenceTimer[s] += dt;
        if (this.pinchAbsenceTimer[s] >= PINCH_ABSENCE_RESET_SEC) {
          this.pinchArmed[s] = false;
          this.pinchArmTimer[s] = 0;
          if (this.pendingPinchSlot === s) {
            this.pendingPinchSlot = null;
            this.pendingPinchTimer = 0;
          }
        }
        continue;
      }

      this.pinchAbsenceTimer[s] = 0;
      const { pinchRatio } = st.hand.fingers;

      if (pinchRatio > PINCH_OPEN_RATIO) {
        // Thumb & Index clearly apart -> arm this hand once held open briefly
        this.pinchArmTimer[s] += dt;
        if (this.pinchArmTimer[s] >= PINCH_ARM_HOLD_SEC && this.pinchCooldown <= 0) {
          this.pinchArmed[s] = true;
        }
      } else if (!this.pinchArmed[s]) {
        this.pinchArmTimer[s] = 0;
      }
    }

    if (this.pinchCooldown > 0) {
      return;
    }

    // 2. If one hand just started pinching, run a 60ms exclusivity check so simultaneous
    //    both-hand pinches cancel cleanly instead of double-firing or misfiring.
    if (this.pendingPinchSlot !== null) {
      const slot = this.pendingPinchSlot;
      const other: 0 | 1 = slot === 0 ? 1 : 0;
      const st = slotStates[slot];
      const otherState = slotStates[other];

      if (
        this.pinchArmed[other] &&
        otherState &&
        otherState.hand.fingers.pinchRatio < PINCH_SIMULTANEOUS_RATIO &&
        otherState.hand.fingers.pinchRatio3D < PINCH_MAX_3D_RATIO
      ) {
        cancelBothPinches();
        return;
      }

      if (st && st.hand.fingers.indexFromWristRatio < PINCH_MIN_INDEX_WRIST_RATIO) {
        this.pendingPinchSlot = null;
        this.pendingPinchTimer = 0;
        this.pinchArmed[slot] = false;
        this.pinchArmTimer[slot] = 0;
        return;
      }

      this.pendingPinchTimer += dt;

      // Support ultra-fast taps (released before 60ms) as well as held pinches
      if (
        (st && st.hand.fingers.pinchRatio > PINCH_RELEASE_RATIO) ||
        this.pendingPinchTimer >= PINCH_CONFIRM_SEC
      ) {
        firePinchStep(slot);
      }
      return;
    }

    // 3. Detect fresh pinch onset on armed hands
    const leftPinched =
      this.pinchArmed[0] && isValidPinch(slotStates[0], PINCH_TRIGGER_RATIO);
    const rightPinched =
      this.pinchArmed[1] && isValidPinch(slotStates[1], PINCH_TRIGGER_RATIO);

    if (leftPinched && rightPinched) {
      cancelBothPinches();
      return;
    }

    if (leftPinched) {
      if (
        this.pinchArmed[1] &&
        slotStates[1] &&
        slotStates[1].hand.fingers.pinchRatio < PINCH_SIMULTANEOUS_RATIO &&
        slotStates[1].hand.fingers.pinchRatio3D < PINCH_MAX_3D_RATIO
      ) {
        cancelBothPinches();
      } else {
        this.pendingPinchSlot = 0;
        this.pendingPinchTimer = 0;
      }
    } else if (rightPinched) {
      if (
        this.pinchArmed[0] &&
        slotStates[0] &&
        slotStates[0].hand.fingers.pinchRatio < PINCH_SIMULTANEOUS_RATIO &&
        slotStates[0].hand.fingers.pinchRatio3D < PINCH_MAX_3D_RATIO
      ) {
        cancelBothPinches();
      } else {
        this.pendingPinchSlot = 1;
        this.pendingPinchTimer = 0;
      }
    }
  }

  private assignHandSlots(): Array<{ slot: 0 | 1; state: TrackedHandSlot }> {
    const confirmed = this.getConfirmedSlots();
    if (confirmed.length >= 2) {
      this.lastSingleHandSlot = null;
      return confirmed;
    }
    if (confirmed.length === 1) {
      const st = confirmed[0].state;
      // Initialize from screen half on single-hand entry, then apply deadband hysteresis
      if (this.lastSingleHandSlot === null) {
        this.lastSingleHandSlot = st.hand.mirroredWristX < 0.5 ? 0 : 1;
      } else if (st.hand.mirroredWristX < 0.44) {
        this.lastSingleHandSlot = 0;
      } else if (st.hand.mirroredWristX > 0.56) {
        this.lastSingleHandSlot = 1;
      }
      return [{ slot: this.lastSingleHandSlot, state: st }];
    }
    this.lastSingleHandSlot = null;
    return [];
  }

  private updatePoseHint(mode: StudioMode): void {
    const confirmed = this.getConfirmedSlots();
    const n = confirmed.length;
    if (n === 0) {
      this.poseHint = 'SHOW HANDS';
      return;
    }

    if (mode === 'box') {
      if (n >= 2) {
        if (this.ringBoxAlpha > 0.15) {
          this.poseHint = '3-TIER STACK ACTIVE · L/R PINCH = THEME';
        } else if (this.topBoxAlpha > 0.15) {
          this.poseHint = '2-TIER STACK · EXTEND RING FINGERS = 3RD BOX';
        } else {
          this.poseHint = 'EXTEND MIDDLE + RING = 2/3-TIER STACK · PINCH = THEME';
        }
      } else {
        this.poseHint = '1-HAND TRIANGLE · PINCH THUMB+INDEX = COLOR';
      }
      return;
    }

    if (mode === 'strange') {
      const activeCount = confirmed.filter(
        ({ state }) => state.hand.palmFrontScore >= 0.4 && state.hand.openness > 0.32,
      ).length;
      const anyBack = confirmed.some(({ state }) => state.hand.palmFrontScore <= -0.25);
      if (activeCount === 2) {
        this.poseHint = 'DUAL PORTALS · L/R PINCH = COLOR';
      } else if (activeCount === 1) {
        this.poseHint = '1 PALM ACTIVE · L/R PINCH = COLOR';
      } else if (anyBack) {
        this.poseHint = 'BACK OF HAND — FACE PALM FORWARD';
      } else {
        this.poseHint = 'OPEN PALM(S) FACING FORWARD';
      }
      return;
    }

    if (mode === 'rasengan') {
      this.poseHint =
        n >= 2 ? 'MOVE HANDS APART / CLOSER TO SCALE' : 'SHOW 2 HANDS FOR RASENGAN';
      return;
    }

    // Gun mode
    const guns = confirmed.filter(({ state }) => state.hand.fingers.isFingerGun);
    if (guns.length >= 2) {
      this.poseHint = 'DUAL GUNS LOCKED · DROP THUMB TO FIRE';
    } else if (guns.length === 1) {
      this.poseHint = 'GUN LOCKED · DROP THUMB OR FLICK UP';
    } else {
      this.poseHint = 'EXTEND INDEX + MIDDLE · CURL RING + PINKY';
    }
  }

  private updateBoxChannel(active: boolean, dt: number, lerpBase: number): void {
    const s0 = this.slots[0]?.confirmed ? this.slots[0] : null;
    const s1 = this.slots[1]?.confirmed ? this.slots[1] : null;

    let targetVideoVerts: Point2D[] | null = null;
    let targetMiddleVerts: Point2D[] | null = null;
    let targetRingVerts: Point2D[] | null = null;
    if (active) {
      if (s0 && s1) {
        const handA = s0.smoothedLandmarks;
        const handB = s1.smoothedLandmarks;
        // Stable slot-locked anatomical order: [Slot0_Thumb, Slot0_Index, Slot1_Thumb, Slot1_Index]
        targetVideoVerts = [
          handA[LM_THUMB_TIP],
          handA[LM_INDEX_TIP],
          handB[LM_THUMB_TIP],
          handB[LM_INDEX_TIP],
        ];
        // 2nd stacked rectangle activates when both hands extend their middle finger (with flip hysteresis)
        if (s0.middleExtendedHeld && s1.middleExtendedHeld) {
          targetMiddleVerts = [handA[LM_MIDDLE_TIP], handB[LM_MIDDLE_TIP]];
          // 3rd stacked rectangle activates on top when both hands also extend their ring finger
          if (s0.ringExtendedHeld && s1.ringExtendedHeld) {
            targetRingVerts = [handA[LM_RING_TIP], handB[LM_RING_TIP]];
          }
        }
      } else if (s0 || s1) {
        const hand = (s0 ?? s1)!.smoothedLandmarks;
        targetVideoVerts = [
          hand[LM_THUMB_TIP],
          hand[LM_INDEX_TIP],
          hand[LM_PINKY_TIP],
        ];
      }
    }

    if (targetVideoVerts) {
      const canInterpolate =
        this.smoothedVideoVertices.length === targetVideoVerts.length &&
        this.boxAlpha > 0.05;

      if (canInterpolate) {
        for (let i = 0; i < targetVideoVerts.length; i++) {
          adaptiveLerp(this.smoothedVideoVertices[i], targetVideoVerts[i], lerpBase, dt);
        }
      } else {
        this.smoothedVideoVertices = targetVideoVerts.map((p) => ({ x: p.x, y: p.y }));
      }
      this.activePolyCount = targetVideoVerts.length;
      this.boxAlpha = Math.min(1, this.boxAlpha + dt * 7.5);
    } else {
      this.boxAlpha = Math.max(0, this.boxAlpha - dt * 6.5);
      if (this.boxAlpha === 0) {
        this.activePolyCount = 0;
        this.smoothedVideoVertices = [];
      }
    }

    if (targetMiddleVerts && this.smoothedVideoVertices.length === 4) {
      const canInterpolateTop =
        this.smoothedMiddleVertices.length === 2 && this.topBoxAlpha > 0.05;

      if (canInterpolateTop) {
        for (let i = 0; i < 2; i++) {
          adaptiveLerp(this.smoothedMiddleVertices[i], targetMiddleVerts[i], lerpBase, dt);
        }
      } else {
        this.smoothedMiddleVertices = targetMiddleVerts.map((p) => ({ x: p.x, y: p.y }));
      }
      this.topBoxAlpha = Math.min(1, this.topBoxAlpha + dt * 7.5);
    } else {
      this.topBoxAlpha = Math.max(0, this.topBoxAlpha - dt * 6.8);
      if (this.topBoxAlpha === 0) {
        this.smoothedMiddleVertices = [];
      }
    }

    if (targetRingVerts && this.smoothedMiddleVertices.length === 2) {
      const canInterpolateRing =
        this.smoothedRingVertices.length === 2 && this.ringBoxAlpha > 0.05;

      if (canInterpolateRing) {
        for (let i = 0; i < 2; i++) {
          adaptiveLerp(this.smoothedRingVertices[i], targetRingVerts[i], lerpBase, dt);
        }
      } else {
        this.smoothedRingVertices = targetRingVerts.map((p) => ({ x: p.x, y: p.y }));
      }
      this.ringBoxAlpha = Math.min(1, this.ringBoxAlpha + dt * 7.5);
    } else {
      this.ringBoxAlpha = Math.max(0, this.ringBoxAlpha - dt * 6.8);
      if (this.ringBoxAlpha === 0) {
        this.smoothedRingVertices = [];
      }
    }
  }

  private updateDualStrangeChannels(
    active: boolean,
    dt: number,
    lerpAlpha: number,
    cover: CoverTransform,
    viewportWidth: number,
    viewportHeight: number,
  ): void {
    const minDim = Math.max(Math.min(viewportWidth, viewportHeight), 1);
    const scaleX = viewportWidth / minDim;
    const scaleY = viewportHeight / minDim;

    const slotStates: [TrackedHandSlot | null, TrackedHandSlot | null] = [null, null];
    if (active) {
      for (const { slot, state } of this.assignHandSlots()) {
        slotStates[slot] = state;
      }
    }

    for (const slotIdx of [0, 1] as const) {
      const st = this.strangeSlots[slotIdx];
      const slotState = slotStates[slotIdx];
      const h = slotState?.hand ?? null;
      const lm = slotState?.smoothedLandmarks ?? null;

      let targetCenter: Point2D | null = null;
      let targetRadius = 0;
      let targetAlpha = 0;
      let energyBoost = 0;

      // Doctor Strange triggers independently on EACH hand whose PALM faces forward & is open!
      if (h && lm && h.palmFrontScore >= 0.4 && h.openness > 0.3) {
        targetCenter = h.palmCenter;

        const pWrist = videoLandmarkToScreen(lm[LM_WRIST].x, lm[LM_WRIST].y, cover);
        const pMid = videoLandmarkToScreen(lm[LM_MIDDLE_TIP].x, lm[LM_MIDDLE_TIP].y, cover);
        const handSpan = Math.hypot((pMid.x - pWrist.x) * scaleX, (pMid.y - pWrist.y) * scaleY);

        targetRadius = clamp(handSpan * 0.72 * (0.72 + h.openness * 0.45), 0.08, 0.34);
        targetAlpha = clamp((h.openness - 0.25) / 0.35, 0.25, 1.0);
        energyBoost = 0.55 + h.openness * 0.7;
      }

      if (targetCenter && targetAlpha > 0.02) {
        if (st.hasCenter && st.alpha > 0.05) {
          st.centerVideo.x += (targetCenter.x - st.centerVideo.x) * lerpAlpha;
          st.centerVideo.y += (targetCenter.y - st.centerVideo.y) * lerpAlpha;
        } else {
          st.centerVideo = { ...targetCenter };
          st.hasCenter = true;
        }
        st.radiusNorm += (targetRadius - st.radiusNorm) * Math.min(1, lerpAlpha * 0.9);
        st.alpha += (targetAlpha - st.alpha) * Math.min(1, dt * 8.5);
      } else {
        st.alpha = Math.max(0, st.alpha - dt * 5.2);
        st.radiusNorm = Math.max(0, st.radiusNorm - dt * 0.35);
        if (st.alpha <= 0.001) {
          st.hasCenter = false;
        }
      }

      const energyRate = energyBoost > st.energy ? dt * 8.0 : dt * 3.0;
      st.energy += (energyBoost - st.energy) * Math.min(1, energyRate);
      // Spin opposite directions slightly on left vs right hand for awesome dual-shield symmetry!
      const spinDir = slotIdx === 0 ? 1 : -1;
      st.spinAngle += spinDir * dt * (1.85 + st.energy * 3.2);
    }
  }

  private updateRasenganChannel(
    active: boolean,
    dt: number,
    lerpAlpha: number,
    cover: CoverTransform,
    viewportWidth: number,
    viewportHeight: number,
  ): void {
    const minDim = Math.max(Math.min(viewportWidth, viewportHeight), 1);
    const scaleX = viewportWidth / minDim;
    const scaleY = viewportHeight / minDim;

    let targetCenter: Point2D | null = null;
    let targetRadius = 0;
    let targetAlpha = 0;
    let energyBoost = 0;

    const s0 = this.slots[0]?.confirmed ? this.slots[0] : null;
    const s1 = this.slots[1]?.confirmed ? this.slots[1] : null;

    // Strictly 2 hands! Scales smaller and bigger according to the gap between both palms.
    if (active && s0 && s1) {
      const hA = s0.hand;
      const hB = s1.hand;

      targetCenter = {
        x: (hA.palmCenter.x + hB.palmCenter.x) * 0.5,
        y: (hA.palmCenter.y + hB.palmCenter.y) * 0.5,
      };

      const pA = videoLandmarkToScreen(hA.palmCenter.x, hA.palmCenter.y, cover);
      const pB = videoLandmarkToScreen(hB.palmCenter.x, hB.palmCenter.y, cover);
      const gapNorm = Math.hypot((pB.x - pA.x) * scaleX, (pB.y - pA.y) * scaleY);

      targetRadius = clamp(gapNorm * 0.45, 0.032, 0.45);
      targetAlpha = 1.0;

      const gapVel = Math.abs(gapNorm - this.prevRasenganGap) / dt;
      this.prevRasenganGap = gapNorm;

      const sizeCharge = clamp(gapNorm * 0.85, 0.25, 1.0);
      energyBoost = clamp(0.45 + sizeCharge * 0.55 + gapVel * 0.7, 0.35, 1.5);
    }

    if (targetCenter && targetAlpha > 0.02) {
      if (this.rasenganHasCenter && this.rasenganAlpha > 0.05) {
        this.rasenganCenterVideo.x +=
          (targetCenter.x - this.rasenganCenterVideo.x) * lerpAlpha;
        this.rasenganCenterVideo.y +=
          (targetCenter.y - this.rasenganCenterVideo.y) * lerpAlpha;
      } else {
        this.rasenganCenterVideo = { ...targetCenter };
        this.rasenganHasCenter = true;
      }
      this.rasenganRadiusNorm +=
        (targetRadius - this.rasenganRadiusNorm) * Math.min(1, lerpAlpha * 0.95);
      this.rasenganAlpha += (targetAlpha - this.rasenganAlpha) * Math.min(1, dt * 8.5);
    } else {
      this.rasenganAlpha = Math.max(0, this.rasenganAlpha - dt * 5.2);
      this.rasenganRadiusNorm = Math.max(0, this.rasenganRadiusNorm - dt * 0.35);
      if (this.rasenganAlpha <= 0.001) {
        this.rasenganHasCenter = false;
      }
    }

    const energyRate = energyBoost > this.rasenganEnergy ? dt * 9.0 : dt * 3.0;
    this.rasenganEnergy += (energyBoost - this.rasenganEnergy) * Math.min(1, energyRate);
    this.rasenganSpinAngle += dt * (3.2 + this.rasenganEnergy * 5.2);
  }

  public buildGeometry(
    cover: CoverTransform,
    invertPairing: boolean,
    studioMode: StudioMode = 'box',
  ): PortalGeometry {
    const screenVerts = this.smoothedVideoVertices.map((pt) =>
      videoLandmarkToScreen(pt.x, pt.y, cover),
    );

    let orderedVertices: Point2D[] = [];
    let orderedTopVertices: Point2D[] = [];
    let orderedRingVertices: Point2D[] = [];
    let boxCrossed = false;

    if (screenVerts.length === 4) {
      // screenVerts = [A_Thumb, A_Index, B_Thumb, B_Index]
      const [aThumb, aIndex, bThumb, bIndex] = screenVerts;

      // Anatomical pairing:
      // - Standard (!invertPairing): [A_Thumb, A_Index, B_Index, B_Thumb]
      //   Index connects to Index, Thumb connects to Thumb -> flipping either hand physically crosses the edges!
      // - Inverted (invertPairing): [A_Thumb, A_Index, B_Thumb, B_Index]
      //   Thumb connects to opposing Index -> opposing L-hands form a clean box, upright hands cross!
      orderedVertices = invertPairing
        ? [aThumb, aIndex, bThumb, bIndex]
        : [aThumb, aIndex, bIndex, bThumb];

      // 2nd stacked rectangle shares the exact smoothed A_Index <-> B_Index seam
      if (this.smoothedMiddleVertices.length === 2 && this.topBoxAlpha > 0.001) {
        const aMiddle = videoLandmarkToScreen(
          this.smoothedMiddleVertices[0].x,
          this.smoothedMiddleVertices[0].y,
          cover,
        );
        const bMiddle = videoLandmarkToScreen(
          this.smoothedMiddleVertices[1].x,
          this.smoothedMiddleVertices[1].y,
          cover,
        );
        orderedTopVertices = invertPairing
          ? [aIndex, aMiddle, bIndex, bMiddle]
          : [aIndex, aMiddle, bMiddle, bIndex];

        // 3rd stacked rectangle shares the exact smoothed A_Middle <-> B_Middle seam
        if (this.smoothedRingVertices.length === 2 && this.ringBoxAlpha > 0.001) {
          const aRing = videoLandmarkToScreen(
            this.smoothedRingVertices[0].x,
            this.smoothedRingVertices[0].y,
            cover,
          );
          const bRing = videoLandmarkToScreen(
            this.smoothedRingVertices[1].x,
            this.smoothedRingVertices[1].y,
            cover,
          );
          orderedRingVertices = invertPairing
            ? [aMiddle, aRing, bMiddle, bRing]
            : [aMiddle, aRing, bRing, bMiddle];
        }
      }

      boxCrossed =
        segmentsCross(
          orderedVertices[0],
          orderedVertices[1],
          orderedVertices[2],
          orderedVertices[3],
        ) ||
        segmentsCross(
          orderedVertices[1],
          orderedVertices[2],
          orderedVertices[3],
          orderedVertices[0],
        );
    } else if (screenVerts.length === 3) {
      orderedVertices = orderClockwise(screenVerts);
    }

    const confirmedSlots = this.getConfirmedSlots();
    const pinchModeActive = studioMode === 'box' || studioMode === 'strange';
    const mappedHands: HandLandmarks2D[] = confirmedSlots.map(({ state }) => {
      const { hand } = state;
      const pinchProgress =
        pinchModeActive &&
        !state.coasting &&
        hand.fingers.pinchRatio3D < PINCH_MAX_3D_RATIO * 1.25 &&
        hand.fingers.indexFromWristRatio >= PINCH_MIN_INDEX_WRIST_RATIO
          ? clamp(
              (PINCH_OPEN_RATIO - hand.fingers.pinchRatio) /
                (PINCH_OPEN_RATIO - PINCH_TRIGGER_RATIO),
              0,
              1,
            )
          : 0;
      return {
        handedness: hand.handedness,
        points: state.smoothedLandmarks.map((pt) => videoLandmarkToScreen(pt.x, pt.y, cover)),
        pinchProgress,
        middleExtended: state.middleExtendedHeld,
        ringExtended: state.ringExtendedHeld,
      };
    });

    const toOrbState = (st: StrangeSlotInternal): OrbEffectState => ({
      center: videoLandmarkToScreen(st.centerVideo.x, st.centerVideo.y, cover),
      radiusNorm: st.radiusNorm,
      alpha: st.alpha,
      spinAngle: st.spinAngle,
      energy: st.energy,
    });

    const strangeHands: [OrbEffectState, OrbEffectState] = [
      toOrbState(this.strangeSlots[0]),
      toOrbState(this.strangeSlots[1]),
    ];

    const rasengan: OrbEffectState = {
      center: videoLandmarkToScreen(
        this.rasenganCenterVideo.x,
        this.rasenganCenterVideo.y,
        cover,
      ),
      radiusNorm: this.rasenganRadiusNorm,
      alpha: this.rasenganAlpha,
      spinAngle: this.rasenganSpinAngle,
      energy: this.rasenganEnergy,
    };

    const gunAllowed = studioMode === 'gun';
    const gunShooters: GunShooterHand[] = this.assignHandSlots().map(({ slot, state }) => {
      const lm = state.smoothedLandmarks;
      const idxMcp = videoLandmarkToScreen(lm[LM_INDEX_MCP].x, lm[LM_INDEX_MCP].y, cover);
      const midMcp = videoLandmarkToScreen(lm[LM_MIDDLE_MCP].x, lm[LM_MIDDLE_MCP].y, cover);
      const idxTip = videoLandmarkToScreen(lm[LM_INDEX_TIP].x, lm[LM_INDEX_TIP].y, cover);
      const midTip = videoLandmarkToScreen(lm[LM_MIDDLE_TIP].x, lm[LM_MIDDLE_TIP].y, cover);

      const muzzle: Point2D = {
        x: (idxTip.x + midTip.x) * 0.5,
        y: (idxTip.y + midTip.y) * 0.5,
      };
      const breech: Point2D = {
        x: (idxMcp.x + midMcp.x) * 0.5,
        y: (idxMcp.y + midMcp.y) * 0.5,
      };

      let dx = muzzle.x - breech.x;
      let dy = muzzle.y - breech.y;
      const len = Math.hypot(dx, dy);
      if (len > 0.004) {
        dx /= len;
        dy /= len;
      } else {
        dx = slot === 0 ? 1 : -1;
        dy = 0;
      }

      return {
        slot,
        muzzle,
        breech,
        aimDir: { x: dx, y: dy },
        isAiming: gunAllowed && state.hand.fingers.isFingerGun,
        thumbPulled: state.hand.fingers.thumbPulled,
      };
    });

    return {
      poseHint: this.poseHint,
      pinchArmed: [this.pinchArmed[0], this.pinchArmed[1]],
      colorStepTriggered: this.colorStepThisFrame,
      vertices: orderedVertices,
      count: this.activePolyCount,
      boxCrossed,
      boxAlpha: this.boxAlpha,
      topVertices: orderedTopVertices,
      topCount: orderedTopVertices.length,
      topBoxAlpha: this.topBoxAlpha,
      ringVertices: orderedRingVertices,
      ringCount: orderedRingVertices.length,
      ringBoxAlpha: this.ringBoxAlpha,
      strangeHands,
      rasengan,
      gunShooters,
      handCount: confirmedSlots.length,
      hands: mappedHands,
    };
  }

  public resetTracking(): void {
    this.slots = [null, null];
    this.poseHint = 'SHOW HANDS';
    this.smoothedVideoVertices = [];
    this.activePolyCount = 0;
    this.boxAlpha = 0;
    this.smoothedMiddleVertices = [];
    this.topBoxAlpha = 0;
    this.smoothedRingVertices = [];
    this.ringBoxAlpha = 0;
    this.strangeSlots = [createEmptyStrangeSlot(0.35), createEmptyStrangeSlot(0.65)];
    this.rasenganHasCenter = false;
    this.rasenganRadiusNorm = 0;
    this.rasenganAlpha = 0;
    this.pinchArmed = [false, false];
    this.pinchArmTimer = [0, 0];
    this.pinchAbsenceTimer = [0, 0];
    this.pinchCooldown = 0;
    this.pendingPinchSlot = null;
    this.pendingPinchTimer = 0;
    this.colorStepThisFrame = 0;
    this.lastSingleHandSlot = null;
    this.lastVideoTime = -1;
  }

  public dispose(): void {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore cleanup errors
      }
      this.landmarker = null;
    }
    this.resetTracking();
  }
}
