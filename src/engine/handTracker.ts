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

const DROPOUT_GRACE_MS = 130;
const MIN_ONSET_CONFIRM_FRAMES = 3;
const MIN_HANDEDNESS_SCORE = 0.5;

// Thumb + Index Air-Pinch color switcher thresholds (blended 2D+3D palmScale-normalized)
const PINCH_OPEN_RATIO = 0.56;
const PINCH_TRIGGER_RATIO = 0.42;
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
  /** True when the middle finger is extended (anchors the 2nd stacked rectangle in 4-Pt Box) */
  middleExtended: boolean;
  /** True when the ring finger is extended (anchors the 3rd stacked rectangle in 4-Pt Box) */
  ringExtended: boolean;
  /** 3D/2D blended distance between Thumb Tip and Index Tip divided by palmScale */
  pinchRatio: number;
  /** 3D distance from Wrist to Index Tip divided by palmScale (guards against closed fists) */
  indexFromWristRatio: number;
}

interface RawHand {
  landmarks: Point2D[];
  handedness: string;
  mirroredWristX: number;
  palmCenter: Point2D;
  openness: number;
  /** Positive (+0.4..+1.0) = PALM facing forward; Negative = BACK of hand facing forward */
  palmFrontScore: number;
  fingers: FingerMetrics;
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
 * Anatomical & geometric sanity filter that rejects phantom detections on faces,
 * chins, necks, or background textures while letting real hands pass effortlessly.
 */
function isPlausibleRealHand(
  lm2D: Point2D[],
  w3D: Point3D[],
  handednessScore: number,
): boolean {
  if (handednessScore < MIN_HANDEDNESS_SCORE) {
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
  if (span2D < 0.06 || span2D > 0.92) {
    return false;
  }

  // 2. Check 3D anatomical palm proportions in worldLandmarks
  const palmLen = dist3D(w3D[LM_WRIST], w3D[LM_MIDDLE_MCP]);
  const knuckleSpan = dist3D(w3D[LM_INDEX_MCP], w3D[LM_PINKY_MCP]);
  if (palmLen < 0.035 || palmLen > 0.17) {
    return false;
  }
  const palmAspect = knuckleSpan / palmLen;
  if (palmAspect < 0.35 || palmAspect > 1.45) {
    return false;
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
  const ringExtended = dRing > dRingPip * 1.03 && dRing > palmScale * 1.12;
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
  // eliminates monocular Z-jitter when fingertips touch/occlude while still rejecting
  // false 2D overlaps where thumb and index are far apart in depth.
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
    ringExtended,
    pinchRatio,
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

  private rawHands: RawHand[] = [];
  private lastSeenHandsMs = 0;
  private onsetConfirmStreak = 0;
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

    // High-precision detection thresholds prevent phantom face/chin hits,
    // while softer tracking confidence keeps locked hands smooth during fast movement.
    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.58,
        minTrackingConfidence: 0.45,
      });
      this.activeDelegate = 'GPU';
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.58,
        minTrackingConfidence: 0.45,
      });
      this.activeDelegate = 'CPU';
    }

    this.lastVideoTime = -1;
    this.lastTimestampMs = 0;
    return this.activeDelegate;
  }

  public update(
    video: HTMLVideoElement,
    nowMs: number,
    cover: CoverTransform,
    options: TrackerUpdateOptions,
  ): PortalGeometry {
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

      const result = this.landmarker.detectForVideo(video, safeTimestamp);
      const extracted: RawHand[] = [];

      if (result.landmarks && result.landmarks.length > 0) {
        for (let i = 0; i < Math.min(result.landmarks.length, 2); i++) {
          const lm = result.landmarks[i];
          if (lm.length < 21) continue;

          const world =
            result.worldLandmarks && result.worldLandmarks[i]?.length >= 21
              ? result.worldLandmarks[i]
              : lm;

          const points2D = lm.map((pt) => ({ x: pt.x, y: pt.y }));
          const points3D: Point3D[] = world.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z }));

          const handednessEntry = result.handednesses?.[i]?.[0];
          const handedness = handednessEntry?.categoryName ?? `Hand ${i + 1}`;
          const handednessScore = handednessEntry?.score ?? 0;

          if (!isPlausibleRealHand(points2D, points3D, handednessScore)) {
            continue;
          }

          const palmCenter = computePalmCenter2D(points2D);
          const openness = computeHandOpenness3D(points3D);
          const palmFrontScore = computePalmFrontScore(points3D, handedness);
          const videoAspect = video.videoWidth / Math.max(video.videoHeight, 1);
          const fingers = analyzeFingers(points3D, points2D, videoAspect);

          extracted.push({
            landmarks: points2D,
            handedness,
            mirroredWristX: 1.0 - lm[LM_WRIST].x,
            palmCenter,
            openness,
            palmFrontScore,
            fingers,
          });
        }
      }

      // Deduplicate ghost double-detection of a single physical hand
      if (extracted.length === 2) {
        const a = extracted[0];
        const b = extracted[1];
        const scaleA = Math.hypot(
          a.landmarks[LM_WRIST].x - a.landmarks[LM_MIDDLE_MCP].x,
          a.landmarks[LM_WRIST].y - a.landmarks[LM_MIDDLE_MCP].y,
        );
        const scaleB = Math.hypot(
          b.landmarks[LM_WRIST].x - b.landmarks[LM_MIDDLE_MCP].x,
          b.landmarks[LM_WRIST].y - b.landmarks[LM_MIDDLE_MCP].y,
        );
        const refScale = Math.max(scaleA, scaleB, 0.04);
        const palmDist = Math.hypot(
          a.palmCenter.x - b.palmCenter.x,
          a.palmCenter.y - b.palmCenter.y,
        );
        const wristDist = Math.hypot(
          a.landmarks[LM_WRIST].x - b.landmarks[LM_WRIST].x,
          a.landmarks[LM_WRIST].y - b.landmarks[LM_WRIST].y,
        );
        if (palmDist < refScale * 0.65 && wristDist < refScale * 0.65) {
          extracted.pop();
        }
      }

      if (extracted.length > 0) {
        extracted.sort((a, b) => a.mirroredWristX - b.mirroredWristX);

        // Require 3 consecutive confirmed frames when appearing from 0 hands
        // so 1-2 frame phantom face glitches never flash or trigger effects!
        if (this.rawHands.length === 0) {
          this.onsetConfirmStreak += 1;
          if (this.onsetConfirmStreak >= MIN_ONSET_CONFIRM_FRAMES) {
            this.rawHands = extracted;
            this.lastSeenHandsMs = nowMs;
          }
        } else {
          this.onsetConfirmStreak = MIN_ONSET_CONFIRM_FRAMES;
          this.rawHands = extracted;
          this.lastSeenHandsMs = nowMs;
        }
      } else {
        this.onsetConfirmStreak = 0;
        if (nowMs - this.lastSeenHandsMs > DROPOUT_GRACE_MS) {
          this.rawHands = [];
        }
      }
    }

    const dt = clamp(options.dt, 0.001, 0.1);
    const lerpBase = clamp(options.smoothing, 0.05, 1.0);
    const lerpAlpha = lerpBase >= 0.999 ? 1.0 : 1.0 - Math.pow(1.0 - lerpBase, dt * 60);

    // Update Thumb + Index Air-Pinch color mode gesture (Right hand = Next, Left hand = Back)
    this.updatePinchSwitchGesture(dt, options.studioMode);

    // Strictly update ONLY the selected studio mode (zero cross-mode conflicts!)
    const mode = options.studioMode;
    this.updateBoxChannel(mode === 'box', dt, lerpAlpha);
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

    const slotHands: [RawHand | null, RawHand | null] = [null, null];
    for (const { slot, hand } of this.assignHandSlots()) {
      slotHands[slot] = hand;
    }

    const isValidPinch = (hand: RawHand | null, threshold: number): boolean =>
      !!hand &&
      hand.fingers.pinchRatio < threshold &&
      hand.fingers.indexFromWristRatio >= PINCH_MIN_INDEX_WRIST_RATIO;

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
      const otherHand = slotHands[other];
      if (!otherHand || otherHand.fingers.pinchRatio <= PINCH_OPEN_RATIO) {
        this.pinchArmed[other] = false;
        this.pinchArmTimer[other] = 0;
      }
    };

    // 1. Update per-hand arming state with brief dropout grace
    for (const s of [0, 1] as const) {
      const h = slotHands[s];
      if (!h) {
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
      const { pinchRatio } = h.fingers;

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
      const h = slotHands[slot];
      const otherHand = slotHands[other];

      if (
        this.pinchArmed[other] &&
        otherHand &&
        otherHand.fingers.pinchRatio < PINCH_SIMULTANEOUS_RATIO
      ) {
        cancelBothPinches();
        return;
      }

      if (h && h.fingers.indexFromWristRatio < PINCH_MIN_INDEX_WRIST_RATIO) {
        this.pendingPinchSlot = null;
        this.pendingPinchTimer = 0;
        this.pinchArmed[slot] = false;
        this.pinchArmTimer[slot] = 0;
        return;
      }

      this.pendingPinchTimer += dt;

      // Support ultra-fast taps (released before 60ms) as well as held pinches
      if (
        (h && h.fingers.pinchRatio > PINCH_RELEASE_RATIO) ||
        this.pendingPinchTimer >= PINCH_CONFIRM_SEC
      ) {
        firePinchStep(slot);
      }
      return;
    }

    // 3. Detect fresh pinch onset on armed hands
    const leftPinched =
      this.pinchArmed[0] && isValidPinch(slotHands[0], PINCH_TRIGGER_RATIO);
    const rightPinched =
      this.pinchArmed[1] && isValidPinch(slotHands[1], PINCH_TRIGGER_RATIO);

    if (leftPinched && rightPinched) {
      cancelBothPinches();
      return;
    }

    if (leftPinched) {
      if (
        this.pinchArmed[1] &&
        slotHands[1] &&
        slotHands[1].fingers.pinchRatio < PINCH_SIMULTANEOUS_RATIO
      ) {
        cancelBothPinches();
      } else {
        this.pendingPinchSlot = 0;
        this.pendingPinchTimer = 0;
      }
    } else if (rightPinched) {
      if (
        this.pinchArmed[0] &&
        slotHands[0] &&
        slotHands[0].fingers.pinchRatio < PINCH_SIMULTANEOUS_RATIO
      ) {
        cancelBothPinches();
      } else {
        this.pendingPinchSlot = 1;
        this.pendingPinchTimer = 0;
      }
    }
  }

  private assignHandSlots(): Array<{ slot: 0 | 1; hand: RawHand }> {
    if (this.rawHands.length >= 2) {
      this.lastSingleHandSlot = null;
      return [
        { slot: 0, hand: this.rawHands[0] },
        { slot: 1, hand: this.rawHands[1] },
      ];
    }
    if (this.rawHands.length === 1) {
      const h = this.rawHands[0];
      // Initialize directly from screen half on entry, then apply deadband hysteresis
      if (this.lastSingleHandSlot === null) {
        this.lastSingleHandSlot = h.mirroredWristX < 0.5 ? 0 : 1;
      } else if (h.mirroredWristX < 0.44) {
        this.lastSingleHandSlot = 0;
      } else if (h.mirroredWristX > 0.56) {
        this.lastSingleHandSlot = 1;
      }
      return [{ slot: this.lastSingleHandSlot, hand: h }];
    }
    this.lastSingleHandSlot = null;
    return [];
  }

  private updatePoseHint(mode: StudioMode): void {
    const n = this.rawHands.length;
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
      const activeCount = this.rawHands.filter(
        (h) => h.palmFrontScore >= 0.4 && h.openness > 0.32,
      ).length;
      const anyBack = this.rawHands.some((h) => h.palmFrontScore <= -0.25);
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
    const guns = this.rawHands.filter((h) => h.fingers.isFingerGun);
    if (guns.length >= 2) {
      this.poseHint = 'DUAL GUNS LOCKED · DROP THUMB TO FIRE';
    } else if (guns.length === 1) {
      this.poseHint = 'GUN LOCKED · DROP THUMB OR FLICK UP';
    } else {
      this.poseHint = 'EXTEND INDEX + MIDDLE · CURL RING + PINKY';
    }
  }

  private updateBoxChannel(active: boolean, dt: number, lerpAlpha: number): void {
    const handCount = this.rawHands.length;

    let targetVideoVerts: Point2D[] | null = null;
    let targetMiddleVerts: Point2D[] | null = null;
    let targetRingVerts: Point2D[] | null = null;
    if (active) {
      if (handCount >= 2) {
        const hA = this.rawHands[0];
        const hB = this.rawHands[1];
        const handA = hA.landmarks;
        const handB = hB.landmarks;
        // Fixed anatomical order: [Left_Thumb, Left_Index, Right_Thumb, Right_Index]
        targetVideoVerts = [
          handA[LM_THUMB_TIP],
          handA[LM_INDEX_TIP],
          handB[LM_THUMB_TIP],
          handB[LM_INDEX_TIP],
        ];
        // 2nd stacked rectangle activates when both hands extend their middle finger
        if (hA.fingers.middleExtended && hB.fingers.middleExtended) {
          targetMiddleVerts = [handA[LM_MIDDLE_TIP], handB[LM_MIDDLE_TIP]];
          // 3rd stacked rectangle activates on top when both hands also extend their ring finger
          if (hA.fingers.ringExtended && hB.fingers.ringExtended) {
            targetRingVerts = [handA[LM_RING_TIP], handB[LM_RING_TIP]];
          }
        }
      } else if (handCount === 1) {
        const hand = this.rawHands[0].landmarks;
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
          const prev = this.smoothedVideoVertices[i];
          const next = targetVideoVerts[i];
          prev.x += (next.x - prev.x) * lerpAlpha;
          prev.y += (next.y - prev.y) * lerpAlpha;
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
          const prev = this.smoothedMiddleVertices[i];
          const next = targetMiddleVerts[i];
          prev.x += (next.x - prev.x) * lerpAlpha;
          prev.y += (next.y - prev.y) * lerpAlpha;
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
          const prev = this.smoothedRingVertices[i];
          const next = targetRingVerts[i];
          prev.x += (next.x - prev.x) * lerpAlpha;
          prev.y += (next.y - prev.y) * lerpAlpha;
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

    const slotHands: [RawHand | null, RawHand | null] = [null, null];
    if (active) {
      for (const { slot, hand } of this.assignHandSlots()) {
        slotHands[slot] = hand;
      }
    }

    for (const slotIdx of [0, 1] as const) {
      const st = this.strangeSlots[slotIdx];
      const h = slotHands[slotIdx];

      let targetCenter: Point2D | null = null;
      let targetRadius = 0;
      let targetAlpha = 0;
      let energyBoost = 0;

      // Doctor Strange triggers independently on EACH hand whose PALM faces forward & is open!
      if (h && h.palmFrontScore >= 0.4 && h.openness > 0.3) {
        targetCenter = h.palmCenter;

        const pWrist = videoLandmarkToScreen(
          h.landmarks[LM_WRIST].x,
          h.landmarks[LM_WRIST].y,
          cover,
        );
        const pMid = videoLandmarkToScreen(
          h.landmarks[LM_MIDDLE_TIP].x,
          h.landmarks[LM_MIDDLE_TIP].y,
          cover,
        );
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

    // Strictly 2 hands! Scales smaller and bigger according to the gap between both palms.
    if (active && this.rawHands.length >= 2) {
      const hA = this.rawHands[0];
      const hB = this.rawHands[1];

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

    const pinchModeActive = studioMode === 'box' || studioMode === 'strange';
    const mappedHands: HandLandmarks2D[] = this.rawHands.map((hand) => {
      const pinchProgress =
        pinchModeActive &&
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
        points: hand.landmarks.map((pt) => videoLandmarkToScreen(pt.x, pt.y, cover)),
        pinchProgress,
        middleExtended: hand.fingers.middleExtended,
        ringExtended: hand.fingers.ringExtended,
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
    const gunShooters: GunShooterHand[] = this.assignHandSlots().map(({ slot, hand }) => {
      const idxMcp = videoLandmarkToScreen(
        hand.landmarks[LM_INDEX_MCP].x,
        hand.landmarks[LM_INDEX_MCP].y,
        cover,
      );
      const midMcp = videoLandmarkToScreen(
        hand.landmarks[LM_MIDDLE_MCP].x,
        hand.landmarks[LM_MIDDLE_MCP].y,
        cover,
      );
      const idxTip = videoLandmarkToScreen(
        hand.landmarks[LM_INDEX_TIP].x,
        hand.landmarks[LM_INDEX_TIP].y,
        cover,
      );
      const midTip = videoLandmarkToScreen(
        hand.landmarks[LM_MIDDLE_TIP].x,
        hand.landmarks[LM_MIDDLE_TIP].y,
        cover,
      );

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
        isAiming: gunAllowed && hand.fingers.isFingerGun,
        thumbPulled: hand.fingers.thumbPulled,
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
      handCount: this.rawHands.length,
      hands: mappedHands,
    };
  }

  public resetTracking(): void {
    this.rawHands = [];
    this.lastSeenHandsMs = 0;
    this.onsetConfirmStreak = 0;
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
