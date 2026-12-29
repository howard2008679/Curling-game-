// Stone physics: friction, curl from rotation, elastic collisions,
// sweeping. Pure functions over plain stone objects so the same code
// drives the game, the aim prediction, the AI search and the tests.
import { SHEET, PHYSICS } from './config.js';

let nextStoneId = 1;
export function makeStone(team, x, y) {
  return {
    id: nextStoneId++, team, x, y, vx: 0, vy: 0, spin: 0,
    angle: Math.random() * Math.PI * 2, moving: false, delivered: false,
    touched: false, removed: false, flash: 0,
  };
}
export const speedOf = (s) => Math.hypot(s.vx, s.vy);
export const distToButton = (s) => Math.hypot(s.x - SHEET.teeX, s.y);
export const inHouse = (s) => distToButton(s) <= SHEET.houseRadii[0] + SHEET.stoneRadius;
export const inFreeGuardZone = (s) =>
  !inHouse(s) && s.x > SHEET.hogX && s.x < SHEET.teeX && Math.abs(s.y) < SHEET.halfWidth;

export function releaseStone(team, angle, speed, spin) {
  const s = makeStone(team, SHEET.hackX, 0);
  s.vx = Math.cos(angle) * speed;
  s.vy = Math.sin(angle) * speed;
  s.spin = spin; // -1..1, sign is the turn, magnitude the rotation rate
  s.moving = true;
  s.delivered = true;
  return s;
}

// Advance every moving stone by dt seconds. `sweeping` lowers friction
// and straightens the curl of the delivered stone. Returns impact
// events [{a, b, strength, x, y}] for sound and particles.
export function stepPhysics(stones, dt, sweepingId = null) {
  const events = [];
  const sub = Math.max(1, Math.ceil(dt / (1 / 480)));
  const h = dt / sub;
  for (let k = 0; k < sub; k++) {
    for (const s of stones) {
      if (s.removed || !s.moving) continue;
      const v = speedOf(s);
      if (v <= PHYSICS.stopSpeed) { s.vx = 0; s.vy = 0; s.moving = false; continue; }
      const swept = s.id === sweepingId;
      const friction = swept ? PHYSICS.sweptFriction : PHYSICS.friction;
      // Curl: rotation bites harder as the stone slows, so the bend
      // comes late in the shot, the way real curling stones behave.
      const curlAccel = s.spin * PHYSICS.curl * (1.15 / (v + 0.45)) * (swept ? 0.38 : 1);
      const px = -s.vy / v, py = s.vx / v; // left of travel
      s.vx += px * curlAccel * h;
      s.vy += py * curlAccel * h;
      const nv = Math.max(0, v - friction * h);
      const scale = nv / v;
      s.vx *= scale; s.vy *= scale;
      s.x += s.vx * h;
      s.y += s.vy * h;
      s.angle += s.spin * 1.9 * h * Math.min(1, v);
      if (nv <= PHYSICS.stopSpeed) { s.vx = 0; s.vy = 0; s.moving = false; }
    }
    // Pairwise collisions, resolved as equal-mass discs.
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i];
      if (a.removed) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j];
        if (b.removed || (!a.moving && !b.moving)) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const min = SHEET.stoneRadius * 2;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        const overlap = (min - d) / 2;
        a.x -= nx * overlap; a.y -= ny * overlap;
        b.x += nx * overlap; b.y += ny * overlap;
        const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
        const along = rvx * nx + rvy * ny;
        if (along >= 0) continue; // already separating
        const impulse = -(1 + PHYSICS.restitution) / 2 * along;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        // Tangential friction drags both stones sideways a little.
        const tx = -ny, ty = nx;
        const tang = (rvx * tx + rvy * ty) * (1 - PHYSICS.tangentialKeep) / 2;
        a.vx += tang * tx; a.vy += tang * ty;
        b.vx -= tang * tx; b.vy -= tang * ty;
        // Rotation passes through the hit: take-outs roll with turn.
        const spinKick = (a.spin - b.spin) * PHYSICS.spinTransfer;
        a.spin -= spinKick * 0.4; b.spin += spinKick;
        a.moving = speedOf(a) > PHYSICS.stopSpeed;
        b.moving = speedOf(b) > PHYSICS.stopSpeed;
        a.touched = b.touched = true;
        a.flash = b.flash = 1;
        events.push({ a, b, strength: Math.min(1, -along / 2.6), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
    }
  }
  return events;
}

export const anyMoving = (stones) => stones.some((s) => !s.removed && s.moving);

// Stones that finish out of play are taken off the sheet.
export function outOfPlay(s) {
  if (Math.abs(s.y) > SHEET.halfWidth + SHEET.stoneRadius * 0.4) return 'side';
  if (s.x - SHEET.stoneRadius > SHEET.backX) return 'back';
  return null;
}

// Simulate a delivery on a clone of the sheet until everything rests.
// Used for the aim preview and by the AI to grade candidate shots.
export function simulateShot(stones, team, angle, speed, spin, sweepPlan = null) {
  const clones = stones.filter((s) => !s.removed).map((s) => ({ ...s, moving: false, vx: 0, vy: 0 }));
  const shot = releaseStone(team, angle, speed, spin);
  shot.id = -1;
  clones.push(shot);
  const path = [{ x: shot.x, y: shot.y }];
  let firstHit = null;
  for (let t = 0; t < 40 && anyMoving(clones); t += 1 / 60) {
    const sweeping = sweepPlan && sweepPlan(t, shot) ? shot.id : null;
    const events = stepPhysics(clones, 1 / 60, sweeping);
    if (!firstHit && events.length) firstHit = { x: events[0].x, y: events[0].y, team: events[0].b.team };
    if (shot.moving && path.length < 1400) path.push({ x: shot.x, y: shot.y });
  }
  for (const s of clones) if (outOfPlay(s)) s.removed = true;
  return { stones: clones, shot, path, firstHit };
}
