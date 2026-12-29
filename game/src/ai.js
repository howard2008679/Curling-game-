// The Azure skip: reads the house, names a plan (guard, draw, freeze,
// take-out, peel, raise), then searches angle/weight/turn combinations
// through the real physics and plays the best one its skill allows.
import { SHEET, DIFFICULTY, MIN_SPEED, MAX_SPEED, otherTeam } from './config.js';
import { simulateShot, distToButton, inHouse, inFreeGuardZone } from './physics.js';
import { scoreEnd } from './rules.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// How good is this sheet for `team`? Counting stones dominate, then
// shot stone, guards in front of our counters, and stones near the
// button. Guards covering the opponent's counters are a liability.
export function evaluateSheet(stones, team) {
  const foe = otherTeam(team);
  const result = scoreEnd(stones);
  let value = 0;
  if (result.team === team) value += 3.2 * result.points;
  if (result.team === foe) value -= 3.2 * result.points;
  for (const s of stones) {
    if (s.removed) continue;
    const d = distToButton(s);
    const sign = s.team === team ? 1 : -1;
    if (inHouse(s)) value += sign * Math.max(0, 1.5 - d * 0.62);
    else if (inFreeGuardZone(s)) {
      // A guard is worth most when it covers a counting stone behind it.
      const covers = stones.some((o) => !o.removed && o.team === s.team && inHouse(o)
        && Math.abs(o.y - s.y) < 0.55 && o.x > s.x);
      value += sign * (covers ? 0.85 : 0.38);
    }
  }
  return value;
}

// Pick the shot the skip would call, in words, before searching numbers.
export function callTheShot(stones, team, stonesLeft, hammer) {
  const foe = otherTeam(team);
  const result = scoreEnd(stones);
  const foeStones = stones.filter((s) => !s.removed && s.team === foe && inHouse(s))
    .sort((a, b) => distToButton(a) - distToButton(b));
  const ourStones = stones.filter((s) => !s.removed && s.team === team && inHouse(s));
  const guards = stones.filter((s) => !s.removed && inFreeGuardZone(s));
  if (result.team === foe && result.points >= 2 && foeStones.length)
    return { plan: 'take-out', text: 'Take out the shot stone — stop the big end' };
  if (result.team === foe && foeStones.length && guards.some((g) => g.team === foe))
    return { plan: 'draw', text: 'Draw around the guard to the button' };
  if (result.team === foe && foeStones.length)
    return { plan: stonesLeft <= 2 ? 'take-out' : 'freeze', text: stonesLeft <= 2 ? 'Hit and stay for shot' : 'Freeze to the shot stone' };
  if (result.team === team && result.points >= 1 && stonesLeft > 2)
    return { plan: 'guard', text: 'Guard the counting stone' };
  if (!ourStones.length && hammer === team && stonesLeft <= 2)
    return { plan: 'draw', text: 'Draw to the button with hammer' };
  if (guards.some((g) => g.team === foe) && !foeStones.length)
    return { plan: 'peel', text: 'Peel the guard and open the house' };
  return { plan: 'draw', text: 'Draw to the four-foot' };
}

// Search candidate deliveries and return the chosen one with its plan.
export function chooseAiShot(stones, team, stonesLeft, hammer, difficulty, rng = Math.random) {
  const skill = DIFFICULTY[difficulty] || DIFFICULTY.pro;
  const call = callTheShot(stones, team, stonesLeft, hammer);
  const baseValue = evaluateSheet(stones, team);
  let best = null;
  const tries = skill.candidates;
  for (let i = 0; i < tries; i++) {
    // Aim points scattered around the house and guard zone.
    const targetX = SHEET.teeX + (rng() - 0.72) * 4.6;
    const targetY = (rng() - 0.5) * 3.4;
    const angle = Math.atan2(targetY, targetX - SHEET.hackX) + (rng() - 0.5) * 0.012;
    const speed = clamp(1.78 + rng() * 2.15, MIN_SPEED, MAX_SPEED);
    const spin = (rng() < 0.5 ? -1 : 1) * (0.35 + rng() * 0.65);
    const sim = simulateShot(stones, team, angle, speed, spin);
    let value = evaluateSheet(sim.stones, team) - baseValue;
    // Small style bonuses so the called shot is the shot played.
    if (call.plan === 'guard' && inFreeGuardZone(sim.shot) && !sim.shot.removed) value += 0.25;
    if (call.plan === 'draw' && inHouse(sim.shot) && !sim.shot.removed) value += 0.2;
    if (call.plan === 'peel' && sim.firstHit) value += 0.15;
    if (!best || value > best.value) best = { angle, speed, spin, value };
  }
  // Skill shows up as execution error on the chosen line and weight.
  const gauss = () => (rng() + rng() + rng() - 1.5) / 1.5;
  return {
    ...call,
    angle: best.angle + gauss() * skill.aimError,
    speed: clamp(best.speed * (1 + gauss() * skill.speedError), MIN_SPEED, MAX_SPEED),
    spin: clamp(best.spin + gauss() * skill.spinError, -1, 1),
    expectedGain: best.value,
  };
}
