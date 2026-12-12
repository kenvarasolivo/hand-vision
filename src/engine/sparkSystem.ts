export type SparkTheme = 'eldritch' | 'rasengan';

export interface SparkEmitParams {
  active: boolean;
  theme: SparkTheme;
  centerX: number;
  centerY: number;
  radiusCss: number;
  alpha: number;
  energy: number;
  intensity: number;
  spinDir?: 1 | -1;
}

interface Spark {
  alive: boolean;
  theme: SparkTheme;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hotness: number;
}

const MAX_SPARKS = 520;
const GRAVITY_ELDRITCH = 540;
const GRAVITY_RASENGAN = 40;

/**
 * 60 FPS pooled additive particle engine supporting:
 * - Dual-hand Doctor Strange fiery tangential golden sparks (counter-rotating per hand!)
 * - Naruto Rasengan electric cyan chakra wind wisps
 */
export class EldritchSparkSystem {
  private readonly pool: Spark[];
  private cursor = 0;
  private emitCarry: [number, number] = [0, 0];

  constructor() {
    this.pool = Array.from({ length: MAX_SPARKS }, () => ({
      alive: false,
      theme: 'eldritch',
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.4,
      size: 1.5,
      hotness: 1,
    }));
  }

  public update(dt: number, emitters: SparkEmitParams[]): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);

    let activeRasengan: SparkEmitParams | null = null;

    for (let eIdx = 0; eIdx < Math.min(emitters.length, 2); eIdx++) {
      const params = emitters[eIdx];
      if (params.active && params.theme === 'rasengan') {
        activeRasengan = params;
      }

      if (
        params.active &&
        params.alpha > 0.06 &&
        params.radiusCss > 8 &&
        params.intensity > 0.02
      ) {
        const radiusFactor = Math.min(Math.max(params.radiusCss / 120, 0.45), 2.2);
        const baseRate = params.theme === 'rasengan' ? 240 : 185;
        const rate =
          (baseRate + params.energy * 230) * radiusFactor * params.intensity * params.alpha;

        this.emitCarry[eIdx] += rate * safeDt;
        const toSpawn = Math.min(Math.floor(this.emitCarry[eIdx]), 24);
        this.emitCarry[eIdx] -= toSpawn;

        for (let i = 0; i < toSpawn; i++) {
          this.spawnSpark(params);
        }
      } else {
        this.emitCarry[eIdx] = 0;
      }
    }

    const dragEldritch = Math.pow(0.24, safeDt);
    const dragRasengan = Math.pow(0.14, safeDt);

    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.pool[i];
      if (!s.alive) continue;

      s.life -= safeDt;
      if (s.life <= 0) {
        s.alive = false;
        continue;
      }

      s.prevX = s.x;
      s.prevY = s.y;

      if (s.theme === 'rasengan') {
        if (activeRasengan) {
          const dx = activeRasengan.centerX - s.x;
          const dy = activeRasengan.centerY - s.y;
          const d = Math.hypot(dx, dy);
          if (d > 8 && d < activeRasengan.radiusCss * 2.2) {
            const pull = 360 * safeDt;
            s.vx += (dx / d) * pull;
            s.vy += (dy / d) * pull;
          }
        }
        s.vx *= dragRasengan;
        s.vy = s.vy * dragRasengan + GRAVITY_RASENGAN * safeDt;
      } else {
        s.vx *= dragEldritch;
        s.vy = s.vy * dragEldritch + GRAVITY_ELDRITCH * safeDt;
      }

      s.x += s.vx * safeDt;
      s.y += s.vy * safeDt;
    }
  }

  private spawnSpark(params: SparkEmitParams): void {
    const s = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_SPARKS;

    const theta = Math.random() * Math.PI * 2;
    const isRasengan = params.theme === 'rasengan';
    const radialJitter = isRasengan
      ? (Math.random() - 0.35) * params.radiusCss * 0.25
      : (Math.random() - 0.5) * 7;
    const r = Math.max(4, params.radiusCss + radialJitter);

    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const dir = params.spinDir ?? 1;
    const tanX = -sinT * dir;
    const tanY = cosT * dir;

    const speedBoost = 1 + params.energy * 0.65;
    const tanSpeed =
      (isRasengan ? 260 + Math.random() * 340 : 180 + Math.random() * 290) * speedBoost;
    const outSpeed = isRasengan
      ? (15 + Math.random() * 145) * (0.8 + params.energy * 0.45)
      : (20 + Math.random() * 115) * (0.8 + params.energy * 0.45);

    const sx = params.centerX + cosT * r;
    const sy = params.centerY + sinT * r;

    s.alive = true;
    s.theme = params.theme;
    s.x = sx;
    s.y = sy;
    s.prevX = sx - tanX * 2.5;
    s.prevY = sy - tanY * 2.5;
    s.vx = tanX * tanSpeed + cosT * outSpeed + (Math.random() - 0.5) * 50;
    s.vy = tanY * tanSpeed + sinT * outSpeed + (Math.random() - 0.5) * 50;
    s.maxLife = isRasengan ? 0.16 + Math.random() * 0.32 : 0.22 + Math.random() * 0.48;
    s.life = s.maxLife;
    s.size = isRasengan ? 1.0 + Math.random() * 1.9 : 0.9 + Math.random() * 1.65;
    s.hotness = 0.65 + Math.random() * 0.35;
  }

  public render(ctx: CanvasRenderingContext2D, dpr: number): void {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.pool[i];
      if (!s.alive) continue;

      const t = s.life / s.maxLife;
      const alpha = Math.min(1, t * 1.35) * s.hotness;
      const trailMul = s.theme === 'rasengan' ? 3.0 : 2.4;

      const tailX = s.x - (s.x - s.prevX) * trailMul;
      const tailY = s.y - (s.y - s.prevY) * trailMul;

      if (s.theme === 'rasengan') {
        const gOuter = Math.round(165 + t * 75);
        ctx.strokeStyle = `rgba(18, ${gOuter}, 255, ${(alpha * 0.52).toFixed(3)})`;
        ctx.lineWidth = s.size * 2.8;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(225, 250, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.8, s.size * 1.0);
        ctx.beginPath();
        ctx.moveTo(s.prevX, s.prevY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      } else {
        const gOuter = Math.round(70 + t * 110);
        ctx.strokeStyle = `rgba(255, ${gOuter}, 8, ${(alpha * 0.52).toFixed(3)})`;
        ctx.lineWidth = s.size * 2.5;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();

        const gCore = Math.round(165 + t * 88);
        const bCore = Math.round(40 + t * 165);
        ctx.strokeStyle = `rgba(255, ${gCore}, ${bCore}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.8, s.size * 0.95);
        ctx.beginPath();
        ctx.moveTo(s.prevX, s.prevY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  public clear(): void {
    this.emitCarry = [0, 0];
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.pool[i].alive = false;
    }
  }
}
