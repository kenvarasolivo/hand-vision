import { GunShooterHand } from '../types';

interface BulletTracer {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

interface MuzzleFlash {
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
  scale: number;
}

interface GunParticle {
  kind: 'spark' | 'smoke' | 'casing';
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  size: number;
}

interface ImpactRing {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  maxRadius: number;
}

interface ActiveLaser {
  x: number;
  y: number;
  dx: number;
  dy: number;
  endX: number;
  endY: number;
}

const BULLET_SPEED = 2350;
const FIRE_COOLDOWN = 0.16;
const FLICK_VELOCITY_PX_S = 260;

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

/**
 * Computes intersection of a ray (ox, oy) + t*(dx, dy) with the viewport bounds [0..w, 0..h].
 */
function rayToViewportEdge(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  w: number,
  h: number,
): { x: number; y: number } {
  let tMin = Infinity;
  if (dx > 1e-4) tMin = Math.min(tMin, (w - ox) / dx);
  else if (dx < -1e-4) tMin = Math.min(tMin, (0 - ox) / dx);
  if (dy > 1e-4) tMin = Math.min(tMin, (h - oy) / dy);
  else if (dy < -1e-4) tMin = Math.min(tMin, (0 - oy) / dy);

  const t = Number.isFinite(tMin) && tMin > 0 ? tMin : Math.hypot(w, h);
  return {
    x: clamp(ox + dx * t, 2, w - 2),
    y: clamp(oy + dy * t, 2, h - 2),
  };
}

/**
 * Real-time Finger-Gun VFX Engine:
 * - Live red tactical laser sight locked onto your pointing index fingertip
 * - Instant shot on aim + instant rapid-fire on thumb-hammer drop + steady semi-auto fire
 * - Starburst muzzle flash, high-speed glowing tracer bolts, ejected brass casings, gunsmoke, and edge impact bursts
 */
export class FingerGunSystem {
  private lasers: ActiveLaser[] = [];
  private tracers: BulletTracer[] = [];
  private flashes: MuzzleFlash[] = [];
  private particles: GunParticle[] = [];
  private impacts: ImpactRing[] = [];

  private slotWasAiming: [boolean, boolean] = [false, false];
  private slotWasThumbPulled: [boolean, boolean] = [false, false];
  private slotPrevMuzzleY: [number | null, number | null] = [null, null];
  private slotCooldown: [number, number] = [0, 0];

  public update(
    dt: number,
    shooters: GunShooterHand[],
    cssWidth: number,
    cssHeight: number,
    fxIntensity: number,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);

    this.slotCooldown[0] = Math.max(0, this.slotCooldown[0] - safeDt);
    this.slotCooldown[1] = Math.max(0, this.slotCooldown[1] - safeDt);

    this.lasers = [];
    const aimingSlot: [boolean, boolean] = [false, false];

    for (const s of shooters) {
      const slot: 0 | 1 = s.slot === 1 ? 1 : 0;
      if (!s.isAiming) continue;

      aimingSlot[slot] = true;

      const mx = s.muzzle.x * cssWidth;
      const my = s.muzzle.y * cssHeight;
      const bx = s.breech.x * cssWidth;
      const by = s.breech.y * cssHeight;

      // Normalize barrel vector in CSS pixel aspect space
      let dx = s.aimDir.x * cssWidth;
      let dy = s.aimDir.y * cssHeight;
      const len = Math.hypot(dx, dy);
      if (len > 1e-4) {
        dx /= len;
        dy /= len;
      } else {
        dx = slot === 0 ? 1 : -1;
        dy = 0;
      }

      const edgeHit = rayToViewportEdge(mx, my, dx, dy, cssWidth, cssHeight);
      this.lasers.push({ x: mx, y: my, dx, dy, endX: edgeHit.x, endY: edgeHit.y });

      // Fire cleanly on:
      // 1. First lock-on into 2-finger gun pose (1 crisp shot, no auto-spam!)
      // 2. Thumb "hammer" drops down
      // 3. Upward recoil flick of the finger gun
      const justLockedGun = !this.slotWasAiming[slot];
      const thumbJustPulled = s.thumbPulled && !this.slotWasThumbPulled[slot];
      const prevY = this.slotPrevMuzzleY[slot];
      const upwardSpeed = prevY !== null ? (prevY - my) / safeDt : 0;
      const wristFlickedUp = this.slotWasAiming[slot] && upwardSpeed > FLICK_VELOCITY_PX_S;

      if ((justLockedGun || thumbJustPulled || wristFlickedUp) && this.slotCooldown[slot] <= 0) {
        this.fireShot(mx, my, bx, by, dx, dy, fxIntensity);
        this.slotCooldown[slot] = FIRE_COOLDOWN;
      }

      this.slotWasAiming[slot] = true;
      this.slotWasThumbPulled[slot] = s.thumbPulled;
      this.slotPrevMuzzleY[slot] = my;
    }

    for (const slot of [0, 1] as const) {
      if (!aimingSlot[slot]) {
        this.slotWasAiming[slot] = false;
        this.slotWasThumbPulled[slot] = false;
        this.slotPrevMuzzleY[slot] = null;
      }
    }

    // Step tracer projectiles
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const b = this.tracers[i];
      b.life -= safeDt;
      b.prevX = b.x;
      b.prevY = b.y;
      b.x += b.vx * safeDt;
      b.y += b.vy * safeDt;

      const hitEdge =
        b.x <= 2 || b.x >= cssWidth - 2 || b.y <= 2 || b.y >= cssHeight - 2;

      if (hitEdge) {
        const hx = clamp(b.x, 4, cssWidth - 4);
        const hy = clamp(b.y, 4, cssHeight - 4);
        this.spawnImpact(hx, hy, -b.vx, -b.vy, fxIntensity);
        this.tracers.splice(i, 1);
      } else if (b.life <= 0) {
        this.tracers.splice(i, 1);
      }
    }

    // Step muzzle flashes
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].life -= safeDt;
      if (this.flashes[i].life <= 0) {
        this.flashes.splice(i, 1);
      }
    }

    // Step impact rings
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      this.impacts[i].life -= safeDt;
      if (this.impacts[i].life <= 0) {
        this.impacts.splice(i, 1);
      }
    }

    // Step sparks, smoke & brass casings
    const sparkDrag = Math.pow(0.18, safeDt);
    const smokeDrag = Math.pow(0.08, safeDt);
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= safeDt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }

      if (p.kind === 'smoke') {
        p.vx *= smokeDrag;
        p.vy = p.vy * smokeDrag - 38 * safeDt;
        p.size += 26 * safeDt;
      } else if (p.kind === 'casing') {
        p.vy += 980 * safeDt;
        p.rot += p.vRot * safeDt;
      } else {
        p.vx *= sparkDrag;
        p.vy = p.vy * sparkDrag + 480 * safeDt;
      }

      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
    }
  }

  private fireShot(
    mx: number,
    my: number,
    bx: number,
    by: number,
    dx: number,
    dy: number,
    fxIntensity: number,
  ): void {
    const angle = Math.atan2(dy, dx);
    const power = 0.7 + fxIntensity * 0.65;

    // 1. High-speed tracer bolt
    this.tracers.push({
      x: mx + dx * 10,
      y: my + dy * 10,
      prevX: mx,
      prevY: my,
      vx: dx * BULLET_SPEED,
      vy: dy * BULLET_SPEED,
      life: 0.75,
      maxLife: 0.75,
    });

    // 2. Crisp starburst muzzle flash at fingertip
    this.flashes.push({
      x: mx + dx * 6,
      y: my + dy * 6,
      angle,
      life: 0.085,
      maxLife: 0.085,
      scale: (24 + Math.random() * 10) * power,
    });

    // 3. Muzzle spark cone
    const sparkCount = Math.round(12 + fxIntensity * 14);
    for (let i = 0; i < sparkCount; i++) {
      const spread = (Math.random() - 0.5) * 0.75;
      const spd = (260 + Math.random() * 540) * power;
      const a = angle + spread;
      this.particles.push({
        kind: 'spark',
        x: mx,
        y: my,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        rot: 0,
        vRot: 0,
        life: 0.14 + Math.random() * 0.22,
        maxLife: 0.36,
        size: 1.4 + Math.random() * 2.0,
      });
    }

    // 4. Subtle drifting gunsmoke puff
    for (let i = 0; i < 3; i++) {
      const a = angle + (Math.random() - 0.5) * 0.65;
      const spd = 60 + Math.random() * 90;
      this.particles.push({
        kind: 'smoke',
        x: mx + dx * 6,
        y: my + dy * 6,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        rot: 0,
        vRot: 0,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
        size: 6 + Math.random() * 5,
      });
    }

    // 5. Ejected spinning golden brass casing from knuckle breech
    const ejectDirX = -dx * 0.35 + (Math.random() - 0.5) * 0.35;
    this.particles.push({
      kind: 'casing',
      x: bx,
      y: by,
      vx: ejectDirX * 260,
      vy: -(240 + Math.random() * 130),
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 10),
      life: 0.65,
      maxLife: 0.65,
      size: 6.5,
    });
  }

  private spawnImpact(
    hx: number,
    hy: number,
    reflVx: number,
    reflVy: number,
    fxIntensity: number,
  ): void {
    this.impacts.push({
      x: hx,
      y: hy,
      life: 0.22,
      maxLife: 0.22,
      maxRadius: 34 + fxIntensity * 28,
    });

    const baseAngle = Math.atan2(reflVy, reflVx);
    const count = Math.round(10 + fxIntensity * 10);
    for (let i = 0; i < count; i++) {
      const a = baseAngle + (Math.random() - 0.5) * 1.4;
      const spd = 160 + Math.random() * 380;
      this.particles.push({
        kind: 'spark',
        x: hx,
        y: hy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        rot: 0,
        vRot: 0,
        life: 0.16 + Math.random() * 0.24,
        maxLife: 0.4,
        size: 1.5 + Math.random() * 2.0,
      });
    }
  }

  public render(ctx: CanvasRenderingContext2D, dpr: number): void {
    if (
      this.lasers.length === 0 &&
      this.tracers.length === 0 &&
      this.flashes.length === 0 &&
      this.particles.length === 0 &&
      this.impacts.length === 0
    ) {
      return;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';

    // 1. Gunsmoke puffs (normal alpha blend)
    for (const p of this.particles) {
      if (p.kind !== 'smoke') continue;
      const t = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = `rgba(210, 215, 225, ${(t * 0.18).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Ejected golden brass casings
    for (const p of this.particles) {
      if (p.kind !== 'casing') continue;
      const t = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(255, 205, 78, ${Math.min(1, t * 1.6).toFixed(3)})`;
      ctx.fillRect(-p.size * 0.65, -p.size * 0.28, p.size * 1.3, p.size * 0.56);
      ctx.restore();
    }

    // Additive glow layer for lasers, flashes, tracers, sparks & impacts
    ctx.globalCompositeOperation = 'lighter';

    // 3. Tactical Red Laser Sights
    for (const l of this.lasers) {
      const grad = ctx.createLinearGradient(l.x, l.y, l.endX, l.endY);
      grad.addColorStop(0, 'rgba(255, 45, 45, 0.78)');
      grad.addColorStop(0.55, 'rgba(255, 25, 25, 0.28)');
      grad.addColorStop(1, 'rgba(255, 20, 20, 0.08)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(l.x, l.y);
      ctx.lineTo(l.endX, l.endY);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 190, 190, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(l.x, l.y);
      ctx.lineTo(l.endX, l.endY);
      ctx.stroke();

      // Laser reticle dot at fingertip muzzle
      ctx.fillStyle = 'rgba(255, 65, 65, 0.9)';
      ctx.beginPath();
      ctx.arc(l.x, l.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. High-Speed Tracer Bolts
    for (const b of this.tracers) {
      const tailX = b.x - (b.x - b.prevX) * 2.4;
      const tailY = b.y - (b.y - b.prevY) * 2.4;

      // Outer amber energy glow
      ctx.strokeStyle = 'rgba(255, 125, 15, 0.82)';
      ctx.lineWidth = 9.0;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // Inner blazing white-gold core
      ctx.strokeStyle = 'rgba(255, 250, 220, 0.98)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(b.prevX, b.prevY);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // 5. Starburst Muzzle Flashes
    for (const f of this.flashes) {
      const t = clamp(f.life / f.maxLife, 0, 1);
      const r = f.scale * (0.55 + 0.55 * t);

      const radial = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r * 1.45);
      radial.addColorStop(0, `rgba(255, 255, 235, ${(t * 0.98).toFixed(3)})`);
      radial.addColorStop(0.35, `rgba(255, 190, 50, ${(t * 0.8).toFixed(3)})`);
      radial.addColorStop(0.75, `rgba(255, 75, 10, ${(t * 0.35).toFixed(3)})`);
      radial.addColorStop(1, 'rgba(255, 40, 0, 0)');

      ctx.fillStyle = radial;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Forward directional flame jet + side spikes
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);

      ctx.fillStyle = `rgba(255, 245, 195, ${(t * 0.95).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(r * 2.1, 0);
      ctx.lineTo(r * 0.2, r * 0.32);
      ctx.lineTo(-r * 0.25, 0);
      ctx.lineTo(r * 0.2, -r * 0.32);
      ctx.closePath();
      ctx.fill();

      // Cross muzzle vents
      ctx.beginPath();
      ctx.moveTo(0, r * 1.05);
      ctx.lineTo(r * 0.18, 0);
      ctx.lineTo(0, -r * 1.05);
      ctx.lineTo(-r * 0.18, 0);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    // 6. Hot Sparks
    for (const p of this.particles) {
      if (p.kind !== 'spark') continue;
      const t = clamp(p.life / p.maxLife, 0, 1);
      ctx.strokeStyle = `rgba(255, ${Math.round(130 + t * 120)}, ${Math.round(t * 140)}, ${t.toFixed(3)})`;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * 0.018, p.y - p.vy * 0.018);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }

    // 7. Edge Impact Shockwave Rings
    for (const imp of this.impacts) {
      const t = 1 - clamp(imp.life / imp.maxLife, 0, 1);
      const radius = imp.maxRadius * t;
      const alpha = (1 - t) * 0.9;
      ctx.strokeStyle = `rgba(255, 185, 65, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 3.2 * (1 - t) + 0.8;
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  public clear(): void {
    this.lasers = [];
    this.tracers = [];
    this.flashes = [];
    this.particles = [];
    this.impacts = [];
    this.slotWasAiming = [false, false];
    this.slotWasThumbPulled = [false, false];
    this.slotPrevMuzzleY = [null, null];
    this.slotCooldown = [0, 0];
  }
}
