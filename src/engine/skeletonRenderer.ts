import { HandLandmarks2D, StudioMode } from '../types';

/**
 * Complete 21 MediaPipe hand landmark bone connections.
 */
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Thumb
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Index finger
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  // Middle finger
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  // Ring finger
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  // Pinky finger & palm bridge
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
] as const;

const BONE_WIDTH = 2.1;
const DOT_RADIUS = 3.8;

/** Draws a crisp Y2K 4-point chrome star flare around an active anchor landmark */
function drawStarFlare(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerR: number,
  innerR: number,
  color: string,
): void {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/**
 * Renders the synced 21-point liquid-chrome & holographic glass hand wireframe
 * in CSS pixel space with luminous specular nodes and Y2K star anchor reticles.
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

    // Compute bounding gradient across this hand for holographic liquid-chrome bones
    const wrist = pts[0];
    const midTip = pts[12];
    const boneGrad = ctx.createLinearGradient(
      wrist.x * cssWidth,
      wrist.y * cssHeight,
      midTip.x * cssWidth,
      midTip.y * cssHeight,
    );
    boneGrad.addColorStop(0, 'rgba(130, 152, 255, 0.92)');
    boneGrad.addColorStop(0.45, 'rgba(232, 244, 255, 0.96)');
    boneGrad.addColorStop(0.78, 'rgba(108, 226, 255, 0.94)');
    boneGrad.addColorStop(1, 'rgba(202, 148, 255, 0.96)');

    // 1. Dark glass-contrast backing halo so chrome wireframe pops over any luminance
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(6, 9, 22, 0.56)';
    ctx.lineWidth = BONE_WIDTH + 2.6;
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [aIdx, bIdx] = HAND_CONNECTIONS[i];
      const a = pts[aIdx];
      const b = pts[bIdx];
      ctx.moveTo(a.x * cssWidth, a.y * cssHeight);
      ctx.lineTo(b.x * cssWidth, b.y * cssHeight);
    }
    ctx.stroke();

    // 2. Iridescent liquid-chrome bone connections
    ctx.beginPath();
    ctx.strokeStyle = boneGrad;
    ctx.lineWidth = BONE_WIDTH;
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [aIdx, bIdx] = HAND_CONNECTIONS[i];
      const a = pts[aIdx];
      const b = pts[bIdx];
      ctx.moveTo(a.x * cssWidth, a.y * cssHeight);
      ctx.lineTo(b.x * cssWidth, b.y * cssHeight);
    }
    ctx.stroke();

    // 3. All 21 luminous chrome-glass joint beads with bright specular pinpoints
    for (let i = 0; i < 21; i++) {
      const p = pts[i];
      const x = p.x * cssWidth;
      const y = p.y * cssHeight;
      const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
      const r = isTip ? DOT_RADIUS + 0.9 : DOT_RADIUS;

      ctx.beginPath();
      ctx.arc(x, y, r + 1.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(6, 8, 20, 0.62)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = isTip ? '#e8f6ff' : '#8fdcff';
      ctx.fill();

      // Tiny chrome specular glint
      ctx.beginPath();
      ctx.arc(x - r * 0.28, y - r * 0.28, r * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }

    // 4. Precision holographic anchor rings + 4-point chrome star flares in 4-Pt Box mode
    if (studioMode === 'box') {
      const anchors = hands.length >= 2 ? [4, 8] : [4, 8, 20];
      ctx.strokeStyle = 'rgba(130, 232, 255, 0.88)';
      ctx.lineWidth = 1.35;
      for (const idx of anchors) {
        const p = pts[idx];
        const px = p.x * cssWidth;
        const py = p.y * cssHeight;
        ctx.beginPath();
        ctx.arc(px, py, DOT_RADIUS + 5.2, 0, Math.PI * 2);
        ctx.stroke();
        drawStarFlare(ctx, px, py, 10.5, 2.2, 'rgba(232, 247, 255, 0.82)');
      }

      // Highlight Middle fingertip (12) in electric orchid-violet when anchoring the 2nd stacked rectangle
      if (hands.length >= 2 && hand.middleExtended) {
        const mid = pts[12];
        const mx = mid.x * cssWidth;
        const my = mid.y * cssHeight;
        ctx.strokeStyle = 'rgba(196, 130, 255, 0.94)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(mx, my, DOT_RADIUS + 5.6, 0, Math.PI * 2);
        ctx.stroke();
        drawStarFlare(ctx, mx, my, 11.5, 2.4, 'rgba(222, 178, 255, 0.86)');

        // Highlight Ring fingertip (16) in prism cyan when anchoring the 3rd stacked rectangle
        if (hand.ringExtended) {
          const ring = pts[16];
          const rx = ring.x * cssWidth;
          const ry = ring.y * cssHeight;
          ctx.strokeStyle = 'rgba(92, 225, 255, 0.96)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(rx, ry, DOT_RADIUS + 5.6, 0, Math.PI * 2);
          ctx.stroke();
          drawStarFlare(ctx, rx, ry, 11.5, 2.4, 'rgba(170, 244, 255, 0.9)');
        }
      }
    }

    // 5. Tactile holographic prism pinch-feedback ring between Thumb (4) & Index (8)
    if ((studioMode === 'box' || studioMode === 'strange') && hand.pinchProgress > 0.15) {
      const t = pts[4];
      const ix = pts[8];
      const tx = t.x * cssWidth;
      const ty = t.y * cssHeight;
      const ixPx = ix.x * cssWidth;
      const iyPx = ix.y * cssHeight;
      const mx = (tx + ixPx) * 0.5;
      const my = (ty + iyPx) * 0.5;
      const p = hand.pinchProgress;

      ctx.beginPath();
      ctx.strokeStyle = `rgba(192, 132, 252, ${0.32 + p * 0.65})`;
      ctx.lineWidth = 1.4 + p * 1.4;
      ctx.moveTo(tx, ty);
      ctx.lineTo(ixPx, iyPx);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(mx, my, 5 + p * 9.5, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(125, 232, 255, ${0.42 + p * 0.58})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      drawStarFlare(ctx, mx, my, 5 + p * 9, 1.5, `rgba(255, 255, 255, ${0.45 + p * 0.5})`);
    }
  }

  ctx.restore();
}
