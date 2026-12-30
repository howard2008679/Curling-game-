// Aurora Sheet — game modes: tournament rivals, one-stone puzzles, the
// daily challenge, achievements and broadcast commentary. Pure data and
// logic (no DOM at module level) so node tests can import it directly;
// localStorage access is guarded with an in-memory fallback.
import { SHEET, DIFFICULTY } from './config.js';
import { makeStone, simulateShot, distToButton, inHouse, inFreeGuardZone, outOfPlay } from './physics.js';
import { scoreEnd } from './rules.js';

const T = SHEET.teeX;
// Puzzle/daily layouts are written relative to the button: L(team, dx, y)
// is a stone dx metres past (+) or short of (-) the tee line.
const L = (team, dx, y) => ({ team, x: +(T + dx).toFixed(3), y });

// ---------------------------------------------------------------- rivals
// Five fictional tournament opponents, club -> world champion. `sweepAt`
// is real wiring: the AI sweepers start working their stone once it slows
// below that speed, so aggressive rivals sweep earlier and carry farther.
export const OPPONENTS = [
  {
    id: 'milo', name: 'Milo Fenn', nickname: 'The Gardener', style: 'guard specialist',
    quote: 'I plant guards. You try to climb over them.',
    difficulty: 'club', ends: 4, aggression: 0.25, sweepAt: 0.95,
  },
  {
    id: 'petra', name: 'Petra Voss', nickname: 'The Wrecking Ball', style: 'take-out artist',
    quote: 'Nice stone. Shame if anything happened to it.',
    difficulty: 'club', ends: 4, aggression: 0.8, sweepAt: 1.05,
  },
  {
    id: 'sana', name: 'Sana Iqbal', nickname: 'The Surgeon', style: 'draw surgeon',
    quote: 'I do not throw stones. I place them.',
    difficulty: 'pro', ends: 6, aggression: 0.45, sweepAt: 1.15,
  },
  {
    id: 'otto', name: 'Otto Lindqvist', nickname: 'The Ice Whisperer', style: 'ice reader',
    quote: 'The ice told me where your stone stops. It is not the house.',
    difficulty: 'pro', ends: 6, aggression: 0.6, sweepAt: 1.28,
  },
  {
    id: 'vera', name: 'Vera Kade', nickname: 'The Aurora Queen', style: 'world champion',
    quote: 'Five came before you this season. The trophy stayed here.',
    difficulty: 'world', ends: 8, aggression: 0.9, sweepAt: 1.4,
  },
].map((o) => ({ ...o, difficultyLabel: DIFFICULTY[o.difficulty].label }));

const opponentSummary = (o) => ({
  name: o.name, nickname: o.nickname, style: o.style, quote: o.quote,
  difficulty: o.difficulty, difficultyLabel: o.difficultyLabel, ends: o.ends,
});

// ------------------------------------------------------------- tournament
// round is the 0-based index of the rival you are about to play (0..4);
// display code adds 1. results[i] is true (beaten) / false (lost to).
// Losing keeps you on the same round for a retry; beating the fifth
// rival crowns a champion and round stays at 4.
export function newTournament() {
  return {
    round: 0,
    opponents: OPPONENTS.map(opponentSummary),
    results: [],       // boolean per finished round
    wins: 0,
    retries: 0,
    champion: false,
  };
}
export function currentOpponent(tournament) {
  if (!tournament) return null;
  return OPPONENTS[Math.min(tournament.round, OPPONENTS.length - 1)];
}
export function recordResult(tournament, won) {
  if (!tournament || tournament.champion) return tournament;
  tournament.results[tournament.round] = Boolean(won);
  if (won) {
    tournament.wins += 1;
    if (tournament.round >= OPPONENTS.length - 1) tournament.champion = true;
    else tournament.round += 1;
  } else {
    tournament.retries += 1; // same round again — the ladder waits
  }
  return tournament;
}

// ---------------------------------------------------------------- puzzles
// Twelve preset-sheet challenges. Amber throws `stonesToThrow` stones
// (usually one); `check` describes the win condition honestly and
// checkPuzzle below evaluates it against the before/after sheet.
// Every layout is verified solvable by a simulateShot grid search in
// tests/modes.test.mjs (see solvePuzzle).
export const PUZZLES = [
  {
    id: 'first-draw', title: 'First Draw', stonesToThrow: 1,
    goal: 'Score 1 — outdraw the azure counter',
    hint: 'Draw weight, a touch of turn. Or be rude and hit it.',
    stones: [L('azure', 0.9, 0.7)],
    check: { type: 'score', n: 1 },
  },
  {
    id: 'four-foot', title: 'Paint the Four-Foot', stonesToThrow: 1,
    goal: 'Land your stone inside the 4-foot ring',
    hint: 'Pure draw weight. Sweep late to hold the line.',
    stones: [L('azure', -2.6, 0.95), L('azure', 1.15, -0.85)],
    check: { type: 'fourFoot' },
  },
  {
    id: 'hit-and-stay', title: 'Hit and Stay', stonesToThrow: 1,
    goal: 'Remove the shot stone and stay in the house',
    hint: 'Take-out weight, nose hit. Roll as little as you can.',
    stones: [L('azure', 0, 0), L('amber', 1.25, 0.8)],
    check: { type: 'hitStay' },
  },
  {
    id: 'double-trouble', title: 'Double Trouble', stonesToThrow: 1,
    goal: 'Take out BOTH azure stones with one shot',
    hint: 'Hit the front stone into the back one. Chain reaction.',
    stones: [L('azure', -0.15, -0.38), L('azure', 0.38, 0.32), L('amber', 1.3, -0.9)],
    check: { type: 'double' },
  },
  {
    id: 'guard-the-counter', title: 'Guard the Counter', stonesToThrow: 1,
    goal: 'Guard your counting stone — stop in the free guard zone in front of it',
    hint: 'Guard weight, straight at your own stone. Do not touch it.',
    stones: [L('amber', 0.15, 0), L('azure', 1.0, 0.85)],
    check: { type: 'guardCounter' },
  },
  {
    id: 'around-the-guard', title: 'Around the Guard', stonesToThrow: 1,
    goal: 'Score 1 without touching the centre guard',
    hint: 'Start wide, let the curl bring you home late.',
    stones: [L('azure', -2.4, 0), L('azure', 0.55, 0.45)],
    check: { type: 'score', n: 1, untouched: [0] },
  },
  {
    id: 'the-freeze', title: 'The Freeze', stonesToThrow: 1,
    goal: 'Freeze to the shot stone — finish touching-close in the house',
    hint: 'Draw weight plus a whisper. Die right against it.',
    stones: [L('azure', -0.2, 0.15), L('amber', 1.1, -0.75)],
    check: { type: 'freeze' },
  },
  {
    id: 'raise-it-in', title: 'Raise It In', stonesToThrow: 1,
    goal: 'Raise your guard into the house and score (shooter stays out)',
    hint: 'Raise weight into your own stone, dead centre.',
    stones: [L('amber', -2.1, 0.1), L('azure', 0.7, -0.65)],
    check: { type: 'raise' },
  },
  {
    id: 'peel-the-guard', title: 'Peel the Guard', stonesToThrow: 1,
    goal: 'Peel the guard — guard and shooter both leave play',
    hint: 'Peel weight, full hit. Open the house up.',
    stones: [L('azure', -2.5, 0.65), L('azure', 0.25, -0.55)],
    check: { type: 'peel', guardIdx: 0 },
  },
  {
    id: 'through-the-port', title: 'Through the Port', stonesToThrow: 1,
    goal: 'Draw through the port into the 4-foot, guards untouched',
    hint: 'Thread the gap. Straight handle, draw weight.',
    stones: [L('azure', -2.6, 0.78), L('azure', -2.6, -0.78), L('azure', 0.85, 0.6)],
    check: { type: 'fourFoot', untouched: [0, 1] },
  },
  {
    id: 'two-stones-to-glory', title: 'Two Stones to Glory', stonesToThrow: 2,
    goal: 'Score 2 with two stones — azure is counting 2',
    hint: 'First stone changes the picture, second one finishes it.',
    stones: [L('azure', -0.15, 0.22), L('azure', 0.55, -0.45), L('amber', 1.2, 0.8)],
    check: { type: 'score', n: 2 },
  },
  {
    id: 'championship-stone', title: 'Championship Stone', stonesToThrow: 1,
    goal: 'Score 2 or more with a single stone',
    hint: 'Remove the shot stone and stay. Your two counters do the rest.',
    stones: [L('azure', 0.05, 0.05), L('amber', -0.55, 0.58), L('amber', 0.78, -0.68)],
    check: { type: 'score', n: 2 },
  },
];

// Fresh live stones for a layout (puzzle, daily or staged sheet).
export function layoutStones(layout) {
  return layout.map((s) => makeStone(s.team, s.x, s.y));
}

// Opponent stones that were in the house before and are gone after.
function houseStonesRemoved(before, after, team = 'azure') {
  let n = 0;
  for (const b of before) {
    if (b.team !== team || !inHouse(b)) continue;
    const a = after.find((s) => s.id === b.id);
    if (!a || a.removed || !inHouse(a)) n += 1;
  }
  return n;
}

// Did the delivered stone(s) achieve the puzzle goal?
// before: sheet snapshot before the first puzzle stone (id/team/x/y),
// after: live stones after the shot, shot: the delivered stone in `after`.
export function checkPuzzle(puzzle, before, after, shot) {
  if (!puzzle || !before || !after || !shot) return false;
  const c = puzzle.check || {};
  if (c.untouched) {
    for (const i of c.untouched) {
      const b = before[i];
      if (!b) continue;
      const a = after.find((s) => s.id === b.id);
      if (!a || a.removed || Math.hypot(a.x - b.x, a.y - b.y) > 0.12) return false;
    }
  }
  const score = scoreEnd(after);
  const amberScores = (n) => score.team === 'amber' && score.points >= n;
  switch (c.type) {
    case 'score':
      return amberScores(c.n || 1);
    case 'fourFoot':
      return !shot.removed && distToButton(shot) <= SHEET.houseRadii[2];
    case 'hitStay':
      return houseStonesRemoved(before, after) >= 1 && !shot.removed && inHouse(shot);
    case 'double':
      return houseStonesRemoved(before, after) >= 2;
    case 'guardCounter': {
      if (!amberScores(1) || shot.removed || !inFreeGuardZone(shot)) return false;
      const counter = before.find((b) => b.team === 'amber' && inHouse(b));
      return Boolean(counter) && shot.x < counter.x && Math.abs(shot.y - counter.y) < 0.62;
    }
    case 'freeze': {
      if (shot.removed || !inHouse(shot)) return false;
      return before.some((b) => {
        if (b.team !== 'azure' || !inHouse(b)) return false;
        const a = after.find((s) => s.id === b.id);
        return a && !a.removed && Math.hypot(a.x - shot.x, a.y - shot.y) <= 0.64;
      });
    }
    case 'raise': {
      if (!amberScores(1)) return false;
      if (!shot.removed && inHouse(shot)) return false; // a raise, not a draw
      return before.some((b) => {
        if (b.team !== 'amber' || inHouse(b)) return false;
        const a = after.find((s) => s.id === b.id);
        return a && !a.removed && inHouse(a);
      });
    }
    case 'peel': {
      const b = before[c.guardIdx ?? 0];
      const a = b && after.find((s) => s.id === b.id);
      const guardGone = !a || a.removed || outOfPlay(a) || a.x < SHEET.hogX;
      const shooterGone = shot.removed || Boolean(outOfPlay(shot));
      return guardGone && shooterGone;
    }
    default:
      return false;
  }
}

// ------------------------------------------------------- puzzle solver
// Grid search over angle/weight/turn through the real physics. Used by
// the tests to prove every puzzle (and sampled dailies) is solvable, and
// available as an honest hint engine. Candidates are ordered so common
// called weights and near-centre lines are tried first; the search stops
// at the first solution. Two-stone challenges use a beam: coarse first
// shots are ranked by sheet value, then each kept state gets a full
// second-shot search.
function shotCandidates(coarse = false) {
  const speeds = [];
  const vStep = coarse ? 0.12 : 0.06;
  for (let v = 1.72; v <= 4.161; v += vStep) speeds.push(+v.toFixed(2));
  const preferred = [3.05, 2.23, 1.98, 2.48, 3.85];
  speeds.sort((a, b) =>
    Math.min(...preferred.map((p) => Math.abs(p - a))) -
    Math.min(...preferred.map((p) => Math.abs(p - b))));
  const angles = [];
  const aStep = coarse ? 0.015 : 0.0075;
  for (let a = -0.115; a <= 0.1151; a += aStep) angles.push(+a.toFixed(4));
  angles.sort((a, b) => Math.abs(a) - Math.abs(b));
  const spins = coarse ? [0.85, -0.85, 0] : [0.85, -0.85, 0, 0.45, -0.45];
  const out = [];
  for (const speed of speeds)
    for (const spin of spins)
      for (const angle of angles) out.push({ angle, speed, spin });
  return out;
}

function sheetValue(stones) {
  const score = scoreEnd(stones);
  let value = 0;
  if (score.team === 'amber') value += 3.2 * score.points;
  if (score.team === 'azure') value -= 3.2 * score.points;
  for (const s of stones) {
    if (s.removed) continue;
    const d = distToButton(s);
    if (inHouse(s)) value += (s.team === 'amber' ? 1 : -1) * Math.max(0, 1.5 - d * 0.62);
  }
  return value;
}

export function solvePuzzle(puzzle) {
  const before = layoutStones(puzzle.stones);
  const throws = puzzle.stonesToThrow || 1;
  let tried = 0;
  const attempt = (stones, cand) => {
    tried += 1;
    return simulateShot(stones, 'amber', cand.angle, cand.speed, cand.spin);
  };
  if (throws <= 1) {
    for (const cand of shotCandidates()) {
      const sim = attempt(before, cand);
      if (checkPuzzle(puzzle, before, sim.stones, sim.shot))
        return { shots: [cand], tried };
    }
    return null;
  }
  // Two stones: beam over coarse first shots, full search for the second.
  const beam = [];
  for (const cand of shotCandidates(true)) {
    const sim = attempt(before, cand);
    if (checkPuzzle(puzzle, before, sim.stones, sim.shot))
      return { shots: [cand], tried };
    beam.push({ cand, stones: sim.stones, value: sheetValue(sim.stones) });
  }
  beam.sort((a, b) => b.value - a.value);
  const seen = new Set();
  const kept = [];
  for (const state of beam) {
    const key = state.stones.filter((s) => !s.removed)
      .map((s) => `${s.team[0]}${s.x.toFixed(1)},${s.y.toFixed(1)}`).sort().join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(state);
    if (kept.length >= 18) break;
  }
  const secondCandidates = shotCandidates();
  for (const state of kept) {
    for (const cand of secondCandidates) {
      const sim = attempt(state.stones, cand);
      if (checkPuzzle(puzzle, before, sim.stones, sim.shot))
        return { shots: [state.cand, cand], tried };
    }
  }
  return null;
}

// ------------------------------------------------------------------ daily
// Deterministic daily challenge: mulberry32 seeded from the date string
// picks a template and jitters its layout, so everyone gets the same
// sheet on the same day and a different one tomorrow.
export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAILY_TEMPLATES = [
  {
    title: 'Daily Double', targetLabel: 'Score 2 with two stones',
    stones: [L('azure', 0.05, 0.05), L('amber', -0.55, 0.58), L('amber', 0.78, -0.68)],
    check: { type: 'score', n: 2 },
  },
  {
    title: 'Daily Draw', targetLabel: 'Land in the 4-foot with two stones',
    stones: [L('azure', -2.6, 0.95), L('azure', 1.15, -0.85)],
    check: { type: 'fourFoot' },
  },
  {
    title: 'Daily Hit', targetLabel: 'Hit and stay with two stones',
    stones: [L('azure', 0, 0), L('amber', 1.25, 0.8)],
    check: { type: 'hitStay' },
  },
  {
    title: 'Daily Guard', targetLabel: 'Guard your counter with two stones',
    stones: [L('amber', 0.15, 0), L('azure', 1.0, 0.85)],
    check: { type: 'guardCounter' },
  },
  {
    title: 'Daily Steal', targetLabel: 'Steal the end — score 1 with two stones',
    stones: [L('azure', -0.15, 0.22), L('azure', 0.55, -0.45), L('amber', 1.2, 0.8)],
    check: { type: 'score', n: 1 },
  },
  {
    title: 'Daily Clear-Out', targetLabel: 'Double take-out with two stones',
    stones: [L('azure', -0.15, -0.38), L('azure', 0.38, 0.32), L('amber', 1.3, -0.9)],
    check: { type: 'double' },
  },
];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dailyChallenge(date = new Date()) {
  let dateKey;
  if (typeof date === 'string') dateKey = date;
  else {
    const pad = (n) => String(n).padStart(2, '0');
    dateKey = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dateLabel = `${DAY_NAMES[utc.getUTCDay()]}, ${MONTH_NAMES[utc.getUTCMonth()]} ${utc.getUTCDate()}, ${utc.getUTCFullYear()}`;
  const rng = mulberry32(hashSeed(`aurora-daily:${dateKey}`));
  const template = DAILY_TEMPLATES[Math.floor(rng() * DAILY_TEMPLATES.length)];
  const stones = template.stones.map((s) => ({
    team: s.team,
    x: +(s.x + (rng() - 0.5) * 0.36).toFixed(3),
    y: +Math.max(-1.7, Math.min(1.7, s.y + (rng() - 0.5) * 0.36)).toFixed(3),
  }));
  return {
    id: `daily-${dateKey}`,
    title: template.title,
    goal: template.targetLabel,
    targetLabel: template.targetLabel,
    dateKey,
    dateLabel,
    stones,
    check: { ...template.check },
    stonesToThrow: 2,
  };
}

// ------------------------------------------------------------ achievements
export const ACHIEVEMENTS = [
  { id: 'first-win', name: 'First Victory', desc: 'Win any match', icon: '★' },
  { id: 'button-draw', name: 'Paint the Button', desc: 'Finish a draw within 30 cm of the button', icon: '◎' },
  { id: 'hit-and-stay', name: 'Hit and Stay', desc: 'Remove a house stone and stay in the house', icon: '✦' },
  { id: 'double-takeout', name: 'Double Trouble', desc: 'Remove two house stones with one shot', icon: '✕✕' },
  { id: 'sweep-master', name: 'Hurry Hard', desc: 'Sweep a stone home into the house', icon: '≋' },
  { id: 'guardian', name: 'Guardian', desc: 'Guard a counting stone in the free guard zone', icon: '⛨' },
  { id: 'steal', name: 'Thief of the House', desc: 'Score an end without the hammer', icon: '♞' },
  { id: 'big-end', name: 'Big End', desc: 'Score 3 or more in one end', icon: 'Ⅲ' },
  { id: 'comeback', name: 'Comeback Kid', desc: 'Win a match after trailing by 3 or more', icon: '↺' },
  { id: 'champion', name: 'Aurora Champion', desc: 'Win the five-rival tournament', icon: '♛' },
  { id: 'puzzle-streak', name: 'Puzzle Streak', desc: 'Solve 3 puzzles in a row', icon: '▦' },
  { id: 'perfect-puzzle', name: 'One and Done', desc: 'Solve a puzzle on the first attempt', icon: '①' },
  { id: 'daily-done', name: 'Daily Ritual', desc: 'Complete a daily challenge', icon: '☀' },
  { id: 'pass-and-play', name: 'Pass & Play', desc: 'Finish a hotseat match', icon: '⇄' },
];

// Pure mapping from a game event to the achievement ids it earns.
export function achievementsForEvent(event = {}) {
  const ids = [];
  if (event.wonMatch || event.champion) ids.push('first-win');
  if (event.champion) ids.push('champion');
  if (event.button) ids.push('button-draw');
  if (event.hitStay) ids.push('hit-and-stay');
  if (event.double) ids.push('double-takeout');
  if (event.sweepMaster) ids.push('sweep-master');
  if (event.guardian) ids.push('guardian');
  if (event.steal) ids.push('steal');
  if (event.bigEnd) ids.push('big-end');
  if (event.comeback) ids.push('comeback');
  if ((event.puzzleStreak || 0) >= 3) ids.push('puzzle-streak');
  if (event.perfectPuzzle) ids.push('perfect-puzzle');
  if (event.dailyDone) ids.push('daily-done');
  if (event.hotseatFinished) ids.push('pass-and-play');
  return ids;
}

// --------------------------------------------------------------- progress
// Persisted progress with guarded localStorage and an in-memory fallback
// (node tests, private browsing, file:// all keep working).
const PROGRESS_KEY = 'aurora-sheet-progress-v1';
let memoryProgress = null;

export function freshProgress() {
  return {
    achievements: [], puzzlesSolved: [], puzzleStreak: 0, bestStreak: 0,
    dailyDone: [], tournamentTitles: 0, matchesWon: 0,
  };
}
export function loadProgress() {
  if (memoryProgress) return memoryProgress;
  memoryProgress = freshProgress();
  try {
    const raw = globalThis.localStorage?.getItem(PROGRESS_KEY);
    if (raw) memoryProgress = { ...freshProgress(), ...JSON.parse(raw) };
  } catch { /* storage unavailable — memory only */ }
  return memoryProgress;
}
export function saveProgress(progress = loadProgress()) {
  memoryProgress = progress;
  try {
    globalThis.localStorage?.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch { /* storage unavailable — memory only */ }
  return progress;
}
export function resetProgressCache() { memoryProgress = null; }

// Returns true only when the achievement is newly unlocked.
export function unlockAchievement(id, progress = loadProgress()) {
  if (!ACHIEVEMENTS.some((a) => a.id === id)) return false;
  if (progress.achievements.includes(id)) return false;
  progress.achievements.push(id);
  saveProgress(progress);
  return true;
}
export function markPuzzleSolved(progress, index) {
  if (!progress.puzzlesSolved.includes(index)) progress.puzzlesSolved.push(index);
  progress.puzzleStreak += 1;
  progress.bestStreak = Math.max(progress.bestStreak, progress.puzzleStreak);
  saveProgress(progress);
  return progress.puzzleStreak;
}
export function markPuzzleFailed(progress) {
  progress.puzzleStreak = 0;
  saveProgress(progress);
}
export function markDailyDone(progress, dateKey) {
  if (!progress.dailyDone.includes(dateKey)) progress.dailyDone.push(dateKey);
  saveProgress(progress);
}

// -------------------------------------------------------------- commentary
// Broadcast one-liners, original to this game. pickCommentary(event, rng)
// draws from the event pool; unknown events fall back to delivery lines.
export const COMMENTARY = {
  delivery: [
    'Away she goes — clean release off the hack.',
    'Stone is away, sweepers hovering, skip watching the line.',
    'Delivered with intent. Now the ice gets its say.',
    'Out of the hand smooth as silk. Hold that line...',
    'The sheet goes quiet. Everyone is reading the curl.',
  ],
  aiDelivery: [
    'The rival skip sends one down with a grin.',
    'Azure stone away — the call was made with confidence.',
    'Here comes the reply. Sweepers are already shouting.',
    'A measured delivery from the other end of the sheet.',
  ],
  contact: [
    'Granite meets granite — you could hear that in the parking lot!',
    'Contact! Stones scatter and the house reshuffles.',
    'A thunderous hit echoes around the arena.',
    'That collision just rewrote the whole end.',
  ],
  takeout: [
    'Removed! The house has a new landlord.',
    'Take-out executed to perfection — gone, and the shooter stays.',
    'That stone has been evicted. No forwarding address.',
    'Clinical. The target never stood a chance.',
  ],
  double: [
    'A DOUBLE! Two stones cleared with a single delivery!',
    'Chain reaction in the house — both of them gone!',
    'One stone, two funerals. What a shot!',
  ],
  guard: [
    'Guard posted. The counter sleeps safely behind it.',
    'A sentinel stone takes up position in front of the house.',
    'That guard is right where the skip drew it on the board.',
    'Protection in place — come and get it, if you dare.',
  ],
  draw: [
    'Drawn in beautifully, curling home late.',
    'Soft hands, softer landing. Right in the rings.',
    'That stone tiptoed into the house and sat down.',
    'Weight judged to the centimetre. Lovely draw.',
  ],
  button: [
    'ON THE BUTTON! You cannot draw it better than that!',
    'Dead centre! The button has a new owner.',
    'Painted the pin — the crowd is on its feet!',
  ],
  miss: [
    'That one sails through — too much weight, no score.',
    'Wide of the mark. The house stays as it was.',
    'It never threatened the rings, that one.',
    'Short of the hog line... the stone is pulled. Ouch.',
  ],
  sweep: [
    'HURRY HARD! The sweepers are burning the ice!',
    'Brooms down, arms flying — they are dragging it home!',
    'Sweep, sweep, sweep — every centimetre counts!',
  ],
  score: [
    'Points on the board and the skip is nodding.',
    'That end belongs to the scoring side — hammer changes hands.',
    'Count them up. A tidy end, well constructed.',
  ],
  steal: [
    'A STEAL! Scoring without the hammer — that stings.',
    'Stolen end! The hammer team walks away empty-handed.',
    'They came for the hammer and left with the points.',
  ],
  blank: [
    'Blank end — hammer stays, nobody blinks.',
    'No score. A chess move of an end.',
    'Blanked on purpose, perhaps. The hammer is worth keeping.',
  ],
  win: [
    'Victory! The handshake line forms at centre ice.',
    'That is the match — what a performance on the Aurora Sheet.',
    'Winners by a whisker or by a mile, it counts the same.',
  ],
  lose: [
    'Defeat today, but the ice remembers. Run it back.',
    'The rival takes it. Lessons were delivered with every stone.',
    'So close. The rematch button is right there.',
  ],
  champion: [
    'CHAMPION! Five rivals, one trophy, zero doubts!',
    'The Aurora Sheet has a new monarch!',
    'From club rookie to champion — what a run up the ladder!',
  ],
  puzzleSolved: [
    'Puzzle solved! The skip called it, the stone obeyed.',
    'Exactly as drawn up. Challenge complete!',
    'That is the shot the puzzle was begging for.',
  ],
  puzzleFail: [
    'Not quite — the puzzle survives another attempt.',
    'So close. Reset the sheet and read it again.',
    'The ice says no. One more try?',
  ],
  daily: [
    'Today\'s daily sheet is set. Same stones for everyone — good luck.',
    'The daily challenge awaits. Two stones, one target.',
  ],
  hotseat: [
    'Pass the device — pride is on the line now.',
    'Hotseat curling: friendships will be tested.',
  ],
};

export function pickCommentary(event, rng = Math.random) {
  const pool = COMMENTARY[event] || COMMENTARY.delivery;
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
}
