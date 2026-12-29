// Headless checks of the game's physics, rules and AI.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHEET } from '../game/src/config.js';
import { makeStone, simulateShot, distToButton, inHouse, inFreeGuardZone } from '../game/src/physics.js';
import { scoreEnd, applyShotRules, snapshotSheet, newMatch, finishEnd, throwOrder } from '../game/src/rules.js';
import { chooseAiShot, evaluateSheet } from '../game/src/ai.js';

test('a draw-weight stone comes to rest in the house', () => {
  const sim = simulateShot([], 'amber', 0, 2.23, 0);
  assert.equal(sim.shot.removed, false);
  assert.ok(inHouse(sim.shot), `rested at x=${sim.shot.x.toFixed(2)}`);
  assert.ok(distToButton(sim.shot) < 1.2);
});

test('a guard-weight stone stops in the free guard zone', () => {
  const sim = simulateShot([], 'amber', 0, 1.98, 0);
  assert.ok(inFreeGuardZone(sim.shot), `rested at x=${sim.shot.x.toFixed(2)}`);
});

test('rotation curls the stone sideways, sign flips the bend', () => {
  const down = simulateShot([], 'amber', 0, 2.23, 0.9).shot;
  const up = simulateShot([], 'amber', 0, 2.23, -0.9).shot;
  const straight = simulateShot([], 'amber', 0, 2.23, 0).shot;
  assert.ok(down.y > straight.y + 0.35, `down-curl y=${down.y.toFixed(2)}`);
  assert.ok(up.y < straight.y - 0.35, `up-curl y=${up.y.toFixed(2)}`);
});

test('sweeping carries the stone farther and straighter', () => {
  const plain = simulateShot([], 'amber', 0, 2.0, 0.9).shot;
  const swept = simulateShot([], 'amber', 0, 2.0, 0.9, () => true).shot;
  assert.ok(swept.x > plain.x + 0.8, `swept ${swept.x.toFixed(2)} vs plain ${plain.x.toFixed(2)}`);
  assert.ok(Math.abs(swept.y) < Math.abs(plain.y));
});

test('a take-out removes the target stone', () => {
  const target = makeStone('azure', SHEET.teeX, 0);
  const sim = simulateShot([target], 'amber', 0, 3.4, 0);
  const struck = sim.stones.find((s) => s.team === 'azure');
  assert.ok(sim.firstHit, 'expected contact');
  assert.ok(struck.removed || distToButton(struck) > 1.6,
    `target ended ${distToButton(struck).toFixed(2)} from button, removed=${struck.removed}`);
});

test('scoring counts only stones nearer than the opponent best', () => {
  const stones = [
    makeStone('amber', SHEET.teeX + 0.1, 0),
    makeStone('amber', SHEET.teeX - 0.5, 0.3),
    makeStone('azure', SHEET.teeX + 0.9, -0.4),
    makeStone('amber', SHEET.teeX + 1.4, 0.6), // farther than azure best: no count
    makeStone('azure', SHEET.teeX - 3, 0),      // guard, not in house
  ];
  const result = scoreEnd(stones);
  assert.equal(result.team, 'amber');
  assert.equal(result.points, 2);
  assert.equal(scoreEnd([]).blank, true);
});

test('free guard zone: early guard removal is undone, shooter removed', () => {
  const guard = makeStone('azure', SHEET.teeX - 2.4, 0);
  const stones = [guard];
  const before = snapshotSheet(stones);
  const sim = simulateShot(stones, 'amber', 0, 3.6, 0);
  const shot = sim.shot;
  const all = [...sim.stones.filter((s) => s.id !== -1), shot];
  // simulateShot clones; rebuild live objects from the result.
  const live = sim.stones.map((s) => ({ ...s }));
  const liveShot = live.find((s) => s.id === -1);
  const rulings = applyShotRules(live, liveShot, 2, before.map((b) => ({ ...b, id: live.find((s) => s.team === 'azure').id })));
  void all; void shot;
  const restored = live.find((s) => s.team === 'azure');
  assert.equal(restored.removed, false);
  assert.ok(Math.abs(restored.x - (SHEET.teeX - 2.4)) < 0.01);
  assert.equal(liveShot.removed, true);
  assert.ok(rulings.some((r) => r.kind === 'fgz'));
});

test('hog line: a stone stopping short untouched is removed', () => {
  const sim = simulateShot([], 'amber', 0, 1.6, 0);
  const live = sim.stones.map((s) => ({ ...s }));
  const shot = live.find((s) => s.id === -1);
  if (shot.x + SHEET.stoneRadius < SHEET.hogX) {
    const rulings = applyShotRules(live, shot, 6, []);
    assert.equal(shot.removed, true);
    assert.ok(rulings.some((r) => r.kind === 'hog'));
  } else {
    assert.fail(`stone reached x=${shot.x.toFixed(2)}, expected short of hog ${SHEET.hogX}`);
  }
});

test('hammer passes to the team scored on; blank end keeps it', () => {
  const match = newMatch(6);
  assert.equal(match.hammer, 'azure');
  finishEnd(match, { team: 'amber', points: 2, blank: false });
  assert.equal(match.hammer, 'azure'); // amber scored, azure keeps/gets hammer
  finishEnd(match, { team: 'azure', points: 1, blank: false });
  assert.equal(match.hammer, 'amber');
  finishEnd(match, { team: null, points: 0, blank: true });
  assert.equal(match.hammer, 'amber');
  assert.deepEqual(match.score, { amber: 2, azure: 1 });
});

test('throw order alternates and hammer throws last', () => {
  const order = throwOrder('azure');
  assert.equal(order.length, 16);
  assert.equal(order[0], 'amber');
  assert.equal(order[15], 'azure');
});

test('AI skip chooses a legal, sensible shot', () => {
  const stones = [makeStone('amber', SHEET.teeX + 0.2, 0.1)];
  let seed = 12345;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const choice = chooseAiShot(stones, 'azure', 4, 'azure', 'pro', rng);
  assert.ok(choice.speed >= 1.55 && choice.speed <= 4.4);
  assert.ok(Math.abs(choice.angle) < 0.2);
  assert.ok(choice.plan && choice.text.length > 5);
  const sim = simulateShot(stones, 'azure', choice.angle, choice.speed, choice.spin);
  assert.ok(evaluateSheet(sim.stones, 'azure') >= evaluateSheet(stones, 'azure') - 1.5);
});
