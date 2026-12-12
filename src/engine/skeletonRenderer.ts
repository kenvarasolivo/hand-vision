import { HandLandmarks2D, StudioMode } from '../types';

/**
 * Complete 21 MediaPipe hand landmark bone connections, grouped by visual hierarchy.
 */
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Palm structural bridge
  [0, 5],
  [5, 9],
  [9, 13],
  [13, 17],
  [0, 17],
  // Thumb
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Index finger
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle finger
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring finger
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky finger
  [17, 18],
  [18, 19],
  [19, 20],
] as const;

const PALM_EDGE_COUNT = 5;

const FINGERTIP_SET = new Set([4, 8, 12, 16, 20]);
const KNUCKLE_SET = new Set([0, 1, 5, 9, 13, 17]);

/** Draws a precision optical aperture ring with subtle micro caliper ticks */
function drawOpticalAperture(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  strokeColor: string,
  fillColor: string,
  ticks = true,
  dashed = false,
): void {
  ctx.save();

  // Subtle frosted interior lens tint
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();

  // Soft dark outer contrast hairline so white ring stays crisp on bright scenes
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // Precision optical ring
  ctx.beginPath();
  if (dashed) {
    ctx.setLineDash([4.5, 3.5]);
  }
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.setLineDash([]);

  // Minimal 4-axis micro caliper ticks (optical focus reticle)
  if (ticks) {
    const inner = radius + 1.8;
    const outer = radius + 4.2;
    ctx.beginPath();
    ctx.moveTo(x, y - inner);
    ctx.lineTo(x, y - outer);
    ctx.moveTo(x, y + inner);
    ctx.lineTo(x, y + outer);
    ctx.moveTo(x - inner, y);
    ctx.lineTo(x - outer, y);
    ctx.moveTo(x + inner, y);
    ctx.lineTo(x + outer, y);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  ctx.restore();
}

/** Draws a subtle spatial radial pinch progress indicator between Thumb & Index */
function drawPinchDial(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  ix: number,
  iy: number,
  progress: number,
): void {
  const p = Math.max(0, Math.min(1, progress));
  const mx = (tx + ix) * 0.5;
  const my = (ty + iy) * 0.5;
  const isLocked = p >= 0.85;
  const dialRadius = 11.5 - p * 1.5;

  ctx.save();

  // Delicate bridging hairline
  const bridgeGrad = ctx.createLinearGradient(tx, ty, ix, iy);
  bridgeGrad.addColorStop(0, `rgba(255, 255, 255, ${0.14 + p * 0.42})`);
  bridgeGrad.addColorStop(0.5, `rgba(255, 255, 255, ${0.32 + p * 0.55})`);
  bridgeGrad.addColorStop(1, `rgba(255, 255, 255, ${0.14 + p * 0.42})`);

  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(ix, iy);
  ctx.strokeStyle = bridgeGrad;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Frosted dark pill backing for the radial dial
  ctx.beginPath();
  ctx.arc(mx, my, dialRadius + 1.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(12, 12, 16, 0.42)';
  ctx.fill();

  // Track ring
  ctx.beginPath();
  ctx.arc(mx, my, dialRadius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Swept progress arc (starts at 12 o'clock)
  const startAngle = -Math.PI / 2;
  const endAngle = startAngle + Math.PI * 2 * p;
  ctx.beginPath();
  ctx.arc(mx, my, dialRadius, startAngle, endAngle);
  ctx.strokeStyle = isLocked ? '#30d158' : '#f5f5f7';
  ctx.lineWidth = 1.9;
  ctx.stroke();

  // Center precision pinpoint
  ctx.beginPath();
  ctx.arc(mx, my, 1.8 + p * 0.8, 0, Math.PI * 2);
  ctx.fillStyle = isLocked ? '#30d158' : 'rgba(255, 255, 255, 0.9)';
  ctx.fill();

  ctx.restore();
}

/**
 * Renders a precision spatial hand mesh in CSS pixel space:
 * whisper-thin frosted hairlines, 3-tier optical joint nodes, precision aperture
 * anchor reticles, and a tactile radial pinch dial.
 */
export function renderHandSkeleton(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  hands: HandLandmarks2D[],
  visible: boolean,
  clearFirst = true,
  studioMode: StudioMode = 'box',
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (clearFirst) {
    ctx.clearRect(0, 0, cssWidth, cssHeight);
  }

  if (!visible || hands.length === 0) {
    return;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const hand of hands) {
    const pts = hand.points;
    if (pts.length < 21) continue;

    // 1. Subtle dark ambient backing so hairlines remain crisp over bright highlights
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.lineWidth = 2.6;
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [aIdx, bIdx] = HAND_CONNECTIONS[i];
      const a = pts[aIdx];
      const b = pts[bIdx];
      ctx.moveTo(a.x * cssWidth, a.y * cssHeight);
      ctx.lineTo(b.x * cssWidth, b.y * cssHeight);
    }
    ctx.stroke();

    // 2. Palm structural scaffold (receded opacity for anatomical clarity)
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(245, 245, 247, 0.24)';
    ctx.lineWidth = 1.05;
    for (let i = 0; i < PALM_EDGE_COUNT; i++) {
      const [aIdx, bIdx] = HAND_CONNECTIONS[i];
      const a = pts[aIdx];
      const b = pts[bIdx];
      ctx.moveTo(a.x * cssWidth, a.y * cssHeight);
      ctx.lineTo(b.x * cssWidth, b.y * cssHeight);
    }
    ctx.stroke();

    // 3. Finger phalanges with gentle wrist-to-tip luminous taper
    const wrist = pts[0];
    const midTip = pts[12];
    const fingerGrad = ctx.createLinearGradient(
      wrist.x * cssWidth,
      wrist.y * cssHeight,
      midTip.x * cssWidth,
      midTip.y * cssHeight,
    );
    fingerGrad.addColorStop(0, 'rgba(245, 245, 247, 0.34)');
    fingerGrad.addColorStop(0.55, 'rgba(245, 245, 247, 0.56)');
    fingerGrad.addColorStop(1, 'rgba(255, 255, 255, 0.84)');

    ctx.beginPath();
    ctx.strokeStyle = fingerGrad;
    ctx.lineWidth = 1.25;
    for (let i = PALM_EDGE_COUNT; i < HAND_CONNECTIONS.length; i++) {
      const [aIdx, bIdx] = HAND_CONNECTIONS[i];
      const a = pts[aIdx];
      const b = pts[bIdx];
      ctx.moveTo(a.x * cssWidth, a.y * cssHeight);
      ctx.lineTo(b.x * cssWidth, b.y * cssHeight);
    }
    ctx.stroke();

    // 4. Precision 3-tier optical joint nodes
    for (let i = 0; i < 21; i++) {
      const p = pts[i];
      const x = p.x * cssWidth;
      const y = p.y * cssHeight;

      if (FINGERTIP_SET.has(i)) {
        // Tier C: Elevated spatial fingertip node
        const isModeAccentTip =
          (studioMode === 'gun' && (i === 8 || i === 12)) ||
          studioMode === 'strange' ||
          studioMode === 'rasengan';

        let tipCore = '#ffffff';
        let tipHalo = 'rgba(255, 255, 255, 0.14)';
        if (isModeAccentTip) {
          if (studioMode === 'strange') {
            tipCore = '#ffdfa8';
            tipHalo = 'rgba(255, 179, 64, 0.2)';
          } else if (studioMode === 'rasengan') {
            tipCore = '#d2f2ff';
            tipHalo = 'rgba(100, 210, 255, 0.22)';
          } else if (studioMode === 'gun') {
            tipCore = '#ff5a52';
            tipHalo = 'rgba(255, 69, 58, 0.22)';
          }
        }

        // Translucent ambient glass halo
        ctx.beginPath();
        ctx.arc(x, y, 6.2, 0, Math.PI * 2);
        ctx.fillStyle = tipHalo;
        ctx.fill();

        // Dark optical contrast bezel
        ctx.beginPath();
        ctx.arc(x, y, 4.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10, 10, 14, 0.56)';
        ctx.fill();

        // Pure luminous node core
        ctx.beginPath();
        ctx.arc(x, y, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = tipCore;
        ctx.fill();
      } else if (KNUCKLE_SET.has(i)) {
        // Tier A: Minimal wrist & metacarpal calibration dot
        ctx.beginPath();
        ctx.arc(x, y, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10, 10, 14, 0.45)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(x, y, 1.85, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 245, 247, 0.62)';
        ctx.fill();
      } else {
        // Tier B: Precision hollow optical joint ring
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(12, 12, 16, 0.52)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(245, 245, 247, 0.78)';
        ctx.lineWidth = 1.15;
        ctx.stroke();
      }
    }

    // 5. Mode-specific optical reticles (zero Y2K stars)
    if (studioMode === 'box') {
      const anchors = hands.length >= 2 ? [4, 8] : [4, 8, 20];
      for (const idx of anchors) {
        const p = pts[idx];
        drawOpticalAperture(
          ctx,
          p.x * cssWidth,
          p.y * cssHeight,
          10.2,
          'rgba(255, 255, 255, 0.9)',
          'rgba(255, 255, 255, 0.07)',
          true,
          false,
        );
      }

      // Layer 2 anchor: Middle fingertip (12) — refined warm champagne optical ring
      if (hands.length >= 2 && hand.middleExtended) {
        const mid = pts[12];
        drawOpticalAperture(
          ctx,
          mid.x * cssWidth,
          mid.y * cssHeight,
          10.8,
          'rgba(255, 224, 158, 0.92)',
          'rgba(255, 214, 10, 0.07)',
          true,
          false,
        );

        // Layer 3 anchor: Ring fingertip (16) — refined sky-silver optical ring
        if (hand.ringExtended) {
          const ring = pts[16];
          drawOpticalAperture(
            ctx,
            ring.x * cssWidth,
            ring.y * cssHeight,
            10.8,
            'rgba(138, 218, 255, 0.94)',
            'rgba(100, 210, 255, 0.08)',
            false,
            true,
          );
        }
      }
    } else if (studioMode === 'gun') {
      // Subtle precision sight reticle on Index fingertip
      const idxTip = pts[8];
      drawOpticalAperture(
        ctx,
        idxTip.x * cssWidth,
        idxTip.y * cssHeight,
        10.5,
        'rgba(255, 69, 58, 0.85)',
        'rgba(255, 69, 58, 0.06)',
        true,
        false,
      );
    }

    // 6. Tactile radial pinch progress dial between Thumb (4) & Index (8)
    if ((studioMode === 'box' || studioMode === 'strange') && hand.pinchProgress > 0.14) {
      const t = pts[4];
      const ix = pts[8];
      drawPinchDial(
        ctx,
        t.x * cssWidth,
        t.y * cssHeight,
        ix.x * cssWidth,
        ix.y * cssHeight,
        hand.pinchProgress,
      );
    }
  }

  ctx.restore();
}
