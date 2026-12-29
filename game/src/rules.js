// Match rules: end scoring, hammer, free-guard-zone and hog-line
// enforcement, and the running scorecard.
import { SHEET, STONES_PER_END, FREE_GUARD_STONES, otherTeam } from './config.js';
import { distToButton, inHouse, inFreeGuardZone, outOfPlay } from './physics.js';

// Only the team with the stone closest to the button scores, one point
// for each of its stones nearer than the opponent's best.
export function scoreEnd(stones) {
  const counting = stones
    .filter((s) => !s.removed && inHouse(s))
    .sort((a, b) => distToButton(a) - distToButton(b));
  if (!counting.length) return { team: null, points: 0, stones: [], blank: true };
  const winner = counting[0].team;
  const bestOther = counting.find((s) => s.team !== winner);
  const limit = bestOther ? distToButton(bestOther) : Infinity;
  const scorers = counting.filter((s) => s.team === winner && distToButton(s) < limit);
  return { team: winner, points: scorers.length, stones: scorers, blank: false };
}

// Who is lying shot right now, and by how much (for the HUD).
export function lyingShot(stones) {
  const inPlay = stones.filter((s) => !s.removed && inHouse(s))
    .sort((a, b) => distToButton(a) - distToButton(b));
  if (!inPlay.length) return null;
  const best = inPlay[0];
  const count = scoreEnd(stones);
  return { team: best.team, distance: distToButton(best), counting: count.points };
}

// Snapshot the sheet before a delivery so rule violations can be undone.
export function snapshotSheet(stones) {
  return stones.map((s) => ({ id: s.id, x: s.x, y: s.y, removed: s.removed }));
}

// After a shot rests, apply the rule book. Returns a list of rulings
// [{kind, text}] to announce, mutating stones as the rules require.
export function applyShotRules(stones, shot, shotNumber, before) {
  const rulings = [];
  // Free guard zone: during the first four stones an opponent guard
  // may not be removed from play. Put it back, take the shooter off.
  if (shotNumber <= FREE_GUARD_STONES) {
    const beforeById = new Map(before.map((b) => [b.id, b]));
    for (const s of stones) {
      if (s.id === shot.id || s.team === shot.team) continue;
      const was = beforeById.get(s.id);
      if (!was || was.removed) continue;
      const wasGuard = inFreeGuardZone({ ...s, x: was.x, y: was.y });
      const goneNow = s.removed || outOfPlay(s) || s.x < SHEET.hogX;
      if (wasGuard && goneNow) {
        s.x = was.x; s.y = was.y; s.vx = 0; s.vy = 0; s.moving = false; s.removed = false;
        shot.removed = true;
        rulings.push({ kind: 'fgz', text: 'Free-guard violation — guard restored, shooter removed' });
      }
    }
  }
  // Hog line: a delivered stone that never reaches the far hog line
  // (and touches nothing) is removed.
  if (!shot.removed && !shot.touched && shot.x + SHEET.stoneRadius < SHEET.hogX) {
    shot.removed = true;
    rulings.push({ kind: 'hog', text: 'Hog-line violation — stone removed' });
  }
  // Anything finishing over the back or side lines leaves the sheet.
  for (const s of stones) {
    if (!s.removed && outOfPlay(s)) {
      s.removed = true;
      if (s.id === shot.id) rulings.push({ kind: 'out', text: 'Through the house — no score for that one' });
    }
  }
  return rulings;
}

export function newMatch(endsTotal) {
  return {
    endsTotal, end: 1, hammer: 'azure', // azure has last stone in end 1
    score: { amber: 0, azure: 0 },
    ends: [], // {amber, azure} per finished end, null while playing
    extraEnd: false,
  };
}

// Record a finished end and decide hammer + whether the match is over.
export function finishEnd(match, result) {
  const row = { amber: 0, azure: 0 };
  if (result.team) { row[result.team] = result.points; match.score[result.team] += result.points; }
  match.ends.push(row);
  // Scoring team gives up the hammer; a blank end keeps it.
  if (result.team) match.hammer = otherTeam(result.team);
  const tied = match.score.amber === match.score.azure;
  const lastScheduled = match.end >= match.endsTotal;
  if (lastScheduled && !tied) return { over: true, winner: match.score.amber > match.score.azure ? 'amber' : 'azure' };
  if (lastScheduled && tied) match.extraEnd = true;
  match.end += 1;
  return { over: false, winner: null };
}

// Throwing order for an end: the team without hammer leads off.
export function throwOrder(hammer) {
  const first = otherTeam(hammer);
  const order = [];
  for (let i = 0; i < STONES_PER_END; i++) order.push(first, hammer);
  return order;
}
