// Headless checks of the game modes: tournament rivals, puzzle
// solvability (proven by searching the real physics), the deterministic
// daily challenge, achievements, commentary and progress persistence.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHEET } from '../game/src/config.js';
import { simulateShot } from '../game/src/physics.js';
import {
  OPPONENTS, PUZZLES, ACHIEVEMENTS, COMMENTARY,
  newTournament, currentOpponent, recordResult,
  layoutStones, checkPuzzle, solvePuzzle,
  dailyChallenge, mulberry32, hashSeed, pickCommentary,
  achievementsForEvent, freshProgress, loadProgress, saveProgress,
  resetProgressCache, unlockAchievement, markPuzzleSolved, markPuzzleFailed, markDailyDone,
} from '../game/src/modes.js';

test('five tournament rivals progress club -> world with rising ends', () => {
  assert.equal(OPPONENTS.length, 5);
  assert.deepEqual(OPPONENTS.map((o) => o.ends), [4, 4, 6, 6, 8]);
  assert.deepEqual(OPPONENTS.map((o) => o.difficulty),
    ['club', 'club', 'pro', 'pro', 'world']);
  const styles = OPPONENTS.map((o) => o.style);
  for (const style of ['guard specialist', 'take-out artist', 'draw surgeon', 'ice reader', 'world champion'])
    assert.ok(styles.includes(style), `missing style ${style}`);
  for (const o of OPPONENTS) {
    assert.ok(o.name && o.nickname && o.quote.length > 10, o.id);
    assert.ok(o.difficultyLabel, o.id);
    assert.ok(o.aggression >= 0 && o.aggression <= 1, o.id);
    assert.ok(o.sweepAt > 0.5 && o.sweepAt < 2, `${o.id} sweepAt`);
  }
  // The champion sweeps earliest — style params are wired, not decorative.
  assert.ok(OPPONENTS[4].sweepAt > OPPONENTS[0].sweepAt);
  assert.equal(new Set(OPPONENTS.map((o) => o.name)).size, 5, 'names are distinct');
});

test('tournament ladder: win advances, loss retries, fifth win crowns', () => {
  const t = newTournament();
  assert.equal(t.round, 0, 'round is the 0-based rival index');
  assert.equal(t.opponents.length, 5);
  assert.equal(currentOpponent(t).name, OPPONENTS[0].name);
  recordResult(t, false);
  assert.equal(t.round, 0, 'loss keeps the round for a retry');
  assert.equal(t.results[0], false);
  assert.equal(t.retries, 1);
  recordResult(t, true);
  assert.equal(t.round, 1);
  assert.equal(t.results[0], true);
  recordResult(t, true);
  recordResult(t, true);
  recordResult(t, true);
  assert.equal(t.round, 4);
  assert.equal(t.champion, false);
  recordResult(t, true);
  assert.equal(t.champion, true);
  assert.equal(t.round, 4, 'round stays on the final rival once champion');
  assert.equal(t.wins, 5);
  assert.deepEqual(t.results, [true, true, true, true, true]);
  recordResult(t, true); // no-op once champion
  assert.equal(t.wins, 5);
});

test('twelve puzzles with goals, hints and preset layouts', () => {
  assert.equal(PUZZLES.length, 12);
  assert.equal(new Set(PUZZLES.map((p) => p.id)).size, 12);
  for (const p of PUZZLES) {
    assert.ok(p.title && p.goal && p.hint, p.id);
    assert.ok(p.stones.length >= 1, p.id);
    assert.ok(p.stonesToThrow === 1 || p.stonesToThrow === 2, p.id);
    for (const s of p.stones) {
      assert.ok(['amber', 'azure'].includes(s.team), p.id);
      assert.ok(s.x > SHEET.hogX && s.x < SHEET.backX, `${p.id} stone x=${s.x}`);
      assert.ok(Math.abs(s.y) < SHEET.halfWidth, `${p.id} stone y=${s.y}`);
    }
    // No two preset stones overlap.
    for (let i = 0; i < p.stones.length; i++)
      for (let j = i + 1; j < p.stones.length; j++) {
        const d = Math.hypot(p.stones[i].x - p.stones[j].x, p.stones[i].y - p.stones[j].y);
        assert.ok(d >= SHEET.stoneRadius * 2 - 0.01, `${p.id} stones ${i}/${j} overlap`);
      }
  }
  assert.ok(PUZZLES.some((p) => p.stonesToThrow === 2), 'at least one two-stone puzzle');
});

test('every puzzle is solvable through the real physics', () => {
  for (const puzzle of PUZZLES) {
    const solution = solvePuzzle(puzzle);
    assert.ok(solution, `${puzzle.title} has no solution in the search grid`);
    assert.ok(solution.shots.length <= puzzle.stonesToThrow, puzzle.title);
    // Replay the found shots independently and re-check the goal.
    const before = layoutStones(puzzle.stones);
    let stones = before;
    let shot = null;
    for (const cand of solution.shots) {
      const sim = simulateShot(stones, 'amber', cand.angle, cand.speed, cand.spin);
      stones = sim.stones;
      shot = sim.shot;
    }
    assert.ok(checkPuzzle(puzzle, before, stones, shot),
      `${puzzle.title} solution does not actually satisfy its goal`);
  }
});

test('checkPuzzle rejects a shot that does nothing', () => {
  for (const puzzle of PUZZLES) {
    const before = layoutStones(puzzle.stones);
    // A stone dribbled short of the hog line solves nothing.
    const sim = simulateShot(before, 'amber', 0.14, 1.6, 0);
    assert.equal(checkPuzzle(puzzle, before, sim.stones, sim.shot), false, puzzle.title);
  }
});

test('daily challenge is deterministic per date and varies by date', () => {
  const a = dailyChallenge('2026-12-30');
  const b = dailyChallenge('2026-12-30');
  assert.deepEqual(a, b, 'same date, same sheet');
  const c = dailyChallenge('2026-12-31');
  assert.notDeepEqual(
    { title: a.title, stones: a.stones },
    { title: c.title, stones: c.stones },
    'different date, different sheet');
  assert.equal(a.stonesToThrow, 2);
  assert.ok(a.dateLabel.includes('2026'));
  assert.ok(a.targetLabel.length > 5);
  // Date objects and date strings agree.
  const fromDate = dailyChallenge(new Date(2026, 11, 30));
  assert.equal(fromDate.dateKey, '2026-12-30');
  assert.deepEqual(fromDate.stones, a.stones);
  // A spread of dates produces a spread of layouts.
  const layouts = new Set();
  for (let d = 1; d <= 28; d++)
    layouts.add(JSON.stringify(dailyChallenge(`2027-02-${String(d).padStart(2, '0')}`).stones));
  assert.ok(layouts.size >= 20, `only ${layouts.size} distinct February layouts`);
});

test('sampled daily challenges are solvable with two stones', () => {
  for (const date of ['2026-12-30', '2026-12-31', '2027-01-01', '2027-02-14', '2027-06-15']) {
    const daily = dailyChallenge(date);
    const solution = solvePuzzle(daily);
    assert.ok(solution, `${date} ${daily.title} (${daily.targetLabel}) unsolvable`);
  }
});

test('seeded rng is deterministic and in range', () => {
  const r1 = mulberry32(hashSeed('aurora'));
  const r2 = mulberry32(hashSeed('aurora'));
  for (let i = 0; i < 100; i++) {
    const v = r1();
    assert.equal(v, r2());
    assert.ok(v >= 0 && v < 1);
  }
  assert.notEqual(hashSeed('2026-12-30'), hashSeed('2026-12-31'));
});

test('achievements are defined and events map to them', () => {
  assert.ok(ACHIEVEMENTS.length >= 10);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
  for (const a of ACHIEVEMENTS) assert.ok(a.name && a.desc && a.icon, a.id);
  assert.deepEqual(achievementsForEvent({}), []);
  assert.ok(achievementsForEvent({ wonMatch: true }).includes('first-win'));
  const champ = achievementsForEvent({ champion: true });
  assert.ok(champ.includes('champion') && champ.includes('first-win'));
  assert.ok(achievementsForEvent({ button: true }).includes('button-draw'));
  assert.ok(achievementsForEvent({ double: true }).includes('double-takeout'));
  assert.ok(achievementsForEvent({ steal: true }).includes('steal'));
  assert.ok(achievementsForEvent({ dailyDone: true }).includes('daily-done'));
  assert.ok(achievementsForEvent({ puzzleStreak: 3 }).includes('puzzle-streak'));
  assert.equal(achievementsForEvent({ puzzleStreak: 2 }).includes('puzzle-streak'), false);
  // Every mapped id exists in the definitions.
  const everything = achievementsForEvent({
    wonMatch: true, champion: true, button: true, hitStay: true, double: true,
    sweepMaster: true, guardian: true, steal: true, bigEnd: true, comeback: true,
    puzzleStreak: 9, perfectPuzzle: true, dailyDone: true, hotseatFinished: true,
  });
  for (const id of everything)
    assert.ok(ACHIEVEMENTS.some((a) => a.id === id), `unknown achievement ${id}`);
});

test('commentary pools are non-empty and pickCommentary draws from them', () => {
  const events = ['delivery', 'aiDelivery', 'contact', 'takeout', 'double', 'guard',
    'draw', 'button', 'miss', 'sweep', 'score', 'steal', 'blank', 'win', 'lose',
    'champion', 'puzzleSolved', 'puzzleFail', 'daily', 'hotseat'];
  for (const event of events) {
    assert.ok(Array.isArray(COMMENTARY[event]) && COMMENTARY[event].length >= 2, event);
    for (const line of COMMENTARY[event]) assert.ok(line.length > 8, event);
    assert.ok(COMMENTARY[event].includes(pickCommentary(event, () => 0)), event);
    assert.ok(COMMENTARY[event].includes(pickCommentary(event, () => 0.999)), event);
  }
  assert.ok(COMMENTARY.delivery.includes(pickCommentary('no-such-event', () => 0)));
});

test('progress persists in memory without localStorage and tracks streaks', () => {
  resetProgressCache();
  const progress = loadProgress();
  assert.deepEqual(progress, freshProgress());
  assert.equal(unlockAchievement('first-win', progress), true);
  assert.equal(unlockAchievement('first-win', progress), false, 'no double unlock');
  assert.equal(unlockAchievement('not-real', progress), false);
  assert.equal(markPuzzleSolved(progress, 0), 1);
  assert.equal(markPuzzleSolved(progress, 1), 2);
  assert.equal(markPuzzleSolved(progress, 2), 3);
  assert.deepEqual(progress.puzzlesSolved, [0, 1, 2]);
  markPuzzleFailed(progress);
  assert.equal(progress.puzzleStreak, 0);
  assert.equal(progress.bestStreak, 3);
  markDailyDone(progress, '2026-12-30');
  markDailyDone(progress, '2026-12-30');
  assert.deepEqual(progress.dailyDone, ['2026-12-30']);
  saveProgress(progress);
  assert.equal(loadProgress(), progress, 'cached progress is the same object');
  resetProgressCache();
});
