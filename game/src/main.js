// Aurora Sheet Curling — game flow and input.
// Modes: exhibition vs the AI skip, a five-rival tournament ladder,
// twelve preset-sheet puzzles, hotseat pass-and-play for two humans,
// and a deterministic daily challenge. Big shots get a slow-motion
// replay; a broadcast camera follows the action; commentary and
// achievements react to what actually happens on the ice.
import { SHEET, TEAMS, DIFFICULTY, MIN_SPEED, MAX_SPEED, STONES_PER_END } from './config.js';
import { makeStone, releaseStone, stepPhysics, anyMoving, simulateShot, distToButton, inHouse, inFreeGuardZone, speedOf } from './physics.js';
import { scoreEnd, applyShotRules, snapshotSheet, newMatch, finishEnd, throwOrder } from './rules.js';
import { chooseAiShot } from './ai.js';
import { ArenaAudio } from './audio.js';
import {
  OPPONENTS, PUZZLES, ACHIEVEMENTS, newTournament, currentOpponent, recordResult,
  layoutStones, checkPuzzle, dailyChallenge, pickCommentary, achievementsForEvent,
  loadProgress, saveProgress, unlockAchievement, markPuzzleSolved, markPuzzleFailed, markDailyDone,
} from './modes.js';
import { VIEW, BUTTONS, drawGame, screenToWorld } from './render.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const progress = loadProgress();

const game = {
  phase: 'menu', // menu|tournament|puzzles|aim|sliding|ai-thinking|end-over|match-over|replay
  mode: 'exhibition', // exhibition|tournament|puzzle|hotseat|daily
  phaseLabel: 'Menu',
  match: newMatch(6),
  stones: [],
  thrown: { amber: 0, azure: 0 },
  order: [], turnIndex: 0,
  aim: { angle: 0, speed: 2.23, spin: 0.85, prediction: null, projected: '' },
  delivered: null, beforeShot: null, beforeFull: [], shotNumber: 0,
  sweep: { active: false, stamina: 1 },
  trail: [], particles: [],
  banner: null, bannerUntil: 0,
  aiPlan: null, aiTimer: 0, endTimer: 0,
  difficulty: 'pro', difficultyLabel: 'Pro', endsChoice: 6,
  tip: 'Tip: sweeping carries a draw farther and straightens its curl.',
  countingStones: [], winner: null, matchOver: false,
  helpOpen: false, paused: false, fast: false,
  audio: new ArenaAudio(),
  mouse: { x: 900, y: 318, down: false },
  keys: new Set(),
  frozen: false,
  // Mode / broadcast state read by the renderer.
  opponent: null,
  tournament: null,
  puzzle: null,
  puzzleList: [],
  selectedPuzzle: 0,
  daily: null,
  commentary: 'Welcome to the Aurora Sheet. The ice is perfect tonight.',
  camera: { mode: 'cover', focusX: SHEET.teeX, zoom: 1, shake: 0 },
  celebration: false,
  replayLabel: '',
  turnTeam: 'amber',
  currentTeam: 'amber',
  puzzleTiles: [],
  achievementsUnlocked: progress.achievements.length,
  achievementTotal: ACHIEVEMENTS.length,
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const currentTeam = () => game.order[game.turnIndex];
const isMatchMode = () => ['exhibition', 'tournament', 'hotseat'].includes(game.mode);
const isChallengeMode = () => game.mode === 'puzzle' || game.mode === 'daily';
const isHumanTeam = (team) => game.mode === 'hotseat' || team === 'amber';

// Menu choices are remembered separately so a tournament match (which
// forces its own difficulty/ends) does not rewrite the menu settings.
let menuDifficulty = 'pro';
let menuEnds = 6;
// Challenge state (puzzle/daily) and per-match bookkeeping.
let challenge = null; // {def, before, attempts, resolved, solved}
let maxDeficit = 0;
let tournamentRecorded = false;
let sweepSeconds = 0;
let sweepSaid = false;
let contactSeen = false;
let shotFrames = [];
let lastShotFrames = [];
let replay = null; // {frames, index, returnPhase, continuation, realStones, realDelivered}
const bannerQueue = [];

function banner(text, seconds = 2.6, queueIfBusy = false) {
  if (queueIfBusy && game.banner && performance.now() < game.bannerUntil) {
    bannerQueue.push({ text, seconds });
    return;
  }
  game.banner = text;
  game.bannerUntil = performance.now() + seconds * 1000;
}
function say(event) {
  game.commentary = pickCommentary(event);
}
function earn(event) {
  for (const id of achievementsForEvent(event)) {
    if (unlockAchievement(id, progress)) {
      const def = ACHIEVEMENTS.find((a) => a.id === id);
      banner(`ACHIEVEMENT — ${def.name.toUpperCase()}`, 3, true);
      game.audio.score(2);
    }
  }
  game.achievementsUnlocked = progress.achievements.length;
}
function refreshPuzzleList() {
  game.puzzleList = PUZZLES.map((p, i) => ({
    title: p.title, goal: p.goal, solved: progress.puzzlesSolved.includes(i),
  }));
  game.puzzleTiles = game.puzzleList;
  if (game.puzzle) {
    game.puzzle.tiles = game.puzzleList;
    game.puzzle.solvedList = [...progress.puzzlesSolved];
  }
}
function syncTurnTeam(team) {
  game.turnTeam = team;
  game.currentTeam = team;
}
function opponentSummary(o) {
  return {
    name: o.name, nickname: o.nickname, style: o.style, quote: o.quote,
    difficulty: o.difficulty, difficultyLabel: o.difficultyLabel, ends: o.ends,
  };
}

// ---- sheet dressing -----------------------------------------------------
function place(team, x, y, angle = 0.6) {
  const s = makeStone(team, x, y);
  s.angle = angle;
  game.stones.push(s);
  return s;
}
// A handsome house cluster behind the menu / tournament / puzzle screens.
function heroStones() {
  game.stones = [];
  place('azure', SHEET.teeX + 0.18, -0.42, 0.9);
  place('amber', SHEET.teeX - 0.55, 0.55, 2.2);
  place('azure', SHEET.teeX + 0.95, 0.72, 1.4);
  place('amber', SHEET.teeX - 2.35, -0.3, 0.3); // guard
  place('azure', SHEET.teeX - 2.9, 0.85, 2.8); // guard
  place('amber', SHEET.teeX + 1.25, -0.95, 1.1);
  game.delivered = null;
  game.countingStones = [];
  game.trail = [];
  game.thrown = { amber: 0, azure: 0 };
  game.order = [];
  game.turnIndex = 0;
  game.aim.prediction = null;
}

// ---- navigation ---------------------------------------------------------
function goMenu() {
  game.phase = 'menu';
  game.mode = 'exhibition';
  game.phaseLabel = 'Menu';
  game.opponent = null;
  game.puzzle = null;
  game.daily = null;
  game.celebration = false;
  game.replayLabel = '';
  game.difficulty = menuDifficulty;
  game.difficultyLabel = DIFFICULTY[menuDifficulty].label;
  game.endsChoice = menuEnds;
  game.match = newMatch(menuEnds);
  game.winner = null;
  game.matchOver = false;
  challenge = null;
  heroStones();
  game.commentary = 'Welcome to the Aurora Sheet. The ice is perfect tonight.';
  game.tip = 'Exhibition, tournament ladder, puzzles, hotseat or the daily — pick your sheet. (T / C / X / D)';
  game.banner = null;
  bannerQueue.length = 0;
  refreshPuzzleList();
}
function goTournament() {
  if (!game.tournament) game.tournament = newTournament();
  game.mode = 'tournament';
  game.phase = 'tournament';
  game.phaseLabel = game.tournament.champion ? 'Champion' : `Round ${game.tournament.round + 1} of ${OPPONENTS.length}`;
  const opp = currentOpponent(game.tournament);
  game.opponent = opponentSummary(opp);
  game.puzzle = null;
  game.daily = null;
  game.celebration = game.tournament.champion;
  heroStones();
  game.commentary = game.tournament.champion
    ? pickCommentary('champion')
    : `"${opp.quote}" — ${opp.name}, ${opp.nickname}`;
  game.tip = game.tournament.champion
    ? 'You beat the ladder. Press R to run it again, or Esc for the menu.'
    : `${opp.name} · ${opp.style} · ${opp.difficultyLabel} · ${opp.ends} ends. PLAY to step on the ice.`;
}
function goPuzzles() {
  game.mode = 'puzzle';
  game.phase = 'puzzles';
  game.phaseLabel = 'Challenges';
  game.opponent = null;
  game.daily = null;
  game.celebration = false;
  challenge = null;
  refreshPuzzleList();
  const firstUnsolved = game.puzzleList.findIndex((p) => !p.solved);
  if (firstUnsolved >= 0 && game.puzzleList[game.selectedPuzzle]?.solved)
    game.selectedPuzzle = firstUnsolved;
  syncPuzzleHud(0, progress.puzzlesSolved.includes(game.selectedPuzzle));
  heroStones();
  game.commentary = 'Twelve preset sheets. One stone each, mostly. No pressure.';
  game.tip = 'Arrows or 1-9 to choose · Enter to play · NEXT jumps to the next unsolved puzzle.';
}
function syncPuzzleHud(attempts, solved) {
  const def = PUZZLES[game.selectedPuzzle];
  game.puzzle = {
    index: game.selectedPuzzle, total: PUZZLES.length,
    title: def.title, goal: def.goal, attempts, solved,
    tiles: game.puzzleList, solvedList: [...progress.puzzlesSolved],
  };
}
function backAction() {
  if (game.phase === 'menu') return;
  if (game.mode === 'puzzle' && game.phase !== 'puzzles') return goPuzzles();
  return goMenu();
}

// ---- match modes --------------------------------------------------------
function startMatch(mode) {
  game.mode = mode;
  game.celebration = false;
  game.winner = null;
  game.matchOver = false;
  game.puzzle = null;
  game.daily = null;
  challenge = null;
  maxDeficit = 0;
  tournamentRecorded = false;
  lastShotFrames = [];
  if (mode === 'tournament') {
    if (!game.tournament || game.tournament.champion) game.tournament = newTournament();
    const opp = currentOpponent(game.tournament);
    game.opponent = opponentSummary(opp);
    game.difficulty = opp.difficulty;
    game.difficultyLabel = opp.difficultyLabel;
    game.endsChoice = opp.ends;
    game.match = newMatch(opp.ends);
  } else if (mode === 'hotseat') {
    game.opponent = null;
    game.endsChoice = menuEnds;
    game.match = newMatch(menuEnds);
  } else {
    game.mode = 'exhibition';
    game.difficulty = menuDifficulty;
    game.difficultyLabel = DIFFICULTY[menuDifficulty].label;
    game.endsChoice = menuEnds;
    game.opponent = {
      name: 'Azure Skip', nickname: 'The House Pro', style: 'all-rounder',
      quote: 'Friendly game. Friendly-ish.', difficultyLabel: game.difficultyLabel,
    };
    game.match = newMatch(menuEnds);
  }
  startEnd();
  if (mode === 'tournament') {
    banner(`ROUND ${game.tournament.round + 1} — ${game.opponent.name.toUpperCase()}`, 3);
    game.commentary = `"${game.opponent.quote}" — ${game.opponent.name}`;
  } else if (mode === 'hotseat') {
    banner('HOTSEAT — AMBER vs AZURE, PASS & PLAY', 3);
    say('hotseat');
  } else {
    banner(`END 1 — ${TEAMS[game.match.hammer].name} HAS THE HAMMER`, 3);
    game.commentary = `Exhibition curling, ${game.difficultyLabel} skip across the sheet.`;
  }
  game.tip = mode === 'hotseat'
    ? 'Pass & play: aim with the mouse, W/S weight, Q/E curl, SPACE throw, hold SPACE to sweep.'
    : 'Aim with the mouse · W/S weight · Q/E curl · SPACE throw · hold SPACE to sweep · V replay.';
}
function startEnd() {
  game.stones = [];
  game.thrown = { amber: 0, azure: 0 };
  game.order = throwOrder(game.match.hammer);
  game.turnIndex = 0;
  game.countingStones = [];
  game.trail = [];
  nextTurn();
}

// ---- challenge modes ----------------------------------------------------
function startChallenge(def, attempts) {
  game.stones = layoutStones(def.stones);
  game.thrown = { amber: 0, azure: 0 };
  game.order = Array(def.stonesToThrow || 1).fill('amber');
  game.turnIndex = 0;
  game.countingStones = [];
  game.trail = [];
  game.celebration = false;
  game.winner = null;
  game.matchOver = false;
  game.match = newMatch(1);
  challenge = {
    def,
    before: game.stones.map((s) => ({ id: s.id, team: s.team, x: s.x, y: s.y, removed: false })),
    attempts, resolved: false, solved: false,
  };
  lastShotFrames = [];
  nextTurn();
}
function startPuzzle(index, attempts = 1) {
  game.mode = 'puzzle';
  game.selectedPuzzle = clamp(index, 0, PUZZLES.length - 1);
  const def = PUZZLES[game.selectedPuzzle];
  game.opponent = null;
  game.daily = null;
  syncPuzzleHud(attempts, false);
  refreshPuzzleList();
  startChallenge(def, attempts);
  banner(`${def.title.toUpperCase()} — ${def.goal.toUpperCase()}`, 3.4);
  game.commentary = def.hint;
  game.tip = `${def.hint}  R retry · N next puzzle · Esc challenge list.`;
}
function startDaily(attempts = 1) {
  game.mode = 'daily';
  const def = dailyChallenge(new Date());
  game.opponent = null;
  game.puzzle = null;
  game.daily = {
    dateLabel: def.dateLabel, targetLabel: def.targetLabel,
    title: def.title, attempts, solved: false, shareText: '',
  };
  startChallenge(def, attempts);
  banner(`DAILY — ${def.targetLabel.toUpperCase()}`, 3.4);
  say('daily');
  game.tip = 'Two stones, one target, same sheet for everyone today. R retry · Esc menu.';
}
function nextUnsolvedPuzzle() {
  refreshPuzzleList();
  for (let step = 1; step <= PUZZLES.length; step++) {
    const i = (game.selectedPuzzle + step) % PUZZLES.length;
    if (!game.puzzleList[i].solved) return startPuzzle(i);
  }
  goPuzzles();
  banner('ALL TWELVE PUZZLES SOLVED — SHEET MASTER', 3.4);
  game.celebration = true;
  confetti(140);
}

// ---- turn flow ----------------------------------------------------------
function nextTurn() {
  if (isChallengeMode()) {
    syncTurnTeam('amber');
    game.phase = 'aim';
    const left = game.order.length - game.turnIndex;
    game.phaseLabel = game.mode === 'puzzle'
      ? `${challenge.def.title} — ${left} stone${left > 1 ? 's' : ''} left`
      : `Daily — ${left} stone${left > 1 ? 's' : ''} left`;
    game.aiPlan = null;
    updatePrediction();
    return;
  }
  if (game.turnIndex >= game.order.length) return endTheEnd();
  const team = currentTeam();
  syncTurnTeam(team);
  if (isHumanTeam(team)) {
    game.phase = 'aim';
    game.aiPlan = null;
    game.phaseLabel = game.mode === 'hotseat'
      ? `${TEAMS[team].name} to throw — pass & play`
      : team === game.match.hammer && game.thrown[team] === STONES_PER_END - 1
        ? 'Last stone — hammer'
        : 'Your stone';
    if (game.mode === 'hotseat')
      banner(`${TEAMS[team].name} TO THROW — PASS & PLAY`, 1.8, true);
    updatePrediction();
  } else {
    game.phase = 'ai-thinking';
    game.aiTimer = 1.15;
    game.phaseLabel = game.opponent ? `${game.opponent.name} is reading the ice` : 'Azure stone';
    const left = STONES_PER_END - game.thrown.azure;
    game.aiPlan = chooseAiShot(game.stones, 'azure', left, game.match.hammer, game.difficulty);
    if (game.aiPlan?.text) game.commentary = `The call: "${game.aiPlan.text}."`;
  }
}

function projectedLabel(sim) {
  const s = sim.shot;
  if (s.removed) return 'THROUGH / OUT';
  if (sim.firstHit) return 'CONTACT!';
  if (inHouse(s)) return distToButton(s) < 0.35 ? 'ON THE BUTTON' : 'IN THE HOUSE';
  if (inFreeGuardZone(s)) return 'GUARD';
  if (s.x < SHEET.hogX) return 'SHORT OF HOG';
  return 'IN PLAY';
}
function updatePrediction() {
  if (game.phase !== 'aim' || challenge?.resolved) return;
  const team = isChallengeMode() ? 'amber' : currentTeam();
  const sim = simulateShot(game.stones, team, game.aim.angle, game.aim.speed, game.aim.spin);
  game.aim.prediction = sim;
  game.aim.projected = projectedLabel(sim);
}

function deliver(team, angle, speed, spin) {
  syncTurnTeam(team);
  game.beforeShot = snapshotSheet(game.stones);
  game.beforeFull = game.stones.map((s) => ({
    id: s.id, team: s.team, x: s.x, y: s.y, removed: s.removed,
  }));
  // Challenges are late-end situations: no free-guard protection, so a
  // peel puzzle can actually peel. Hog-line rule still applies.
  game.shotNumber = isChallengeMode() ? 9 + game.turnIndex : game.turnIndex + 1;
  const stone = releaseStone(team, angle, speed, spin);
  game.stones.push(stone);
  game.delivered = stone;
  game.thrown[team] += 1;
  game.phase = 'sliding';
  game.phaseLabel = isHumanTeam(team) ? 'Sweep it!' : `${game.opponent?.name || 'Azure'} stone away`;
  game.sweep.stamina = 1;
  game.sweep.active = false;
  sweepSeconds = 0;
  sweepSaid = false;
  contactSeen = false;
  shotFrames = [];
  recordFrame();
  say(isHumanTeam(team) ? 'delivery' : 'aiDelivery');
  game.audio.ensure();
  game.audio.release();
}

// Stones that were in the house for `team` before the shot and are gone now.
function houseStonesGone(before, team) {
  let n = 0;
  for (const b of before) {
    if (b.team !== team || !inHouse(b)) continue;
    const a = game.stones.find((s) => s.id === b.id);
    if (!a || a.removed || !inHouse(a)) n += 1;
  }
  return n;
}

function finishShot() {
  const shot = game.delivered;
  const beforeFull = game.beforeFull || [];
  const rulings = applyShotRules(game.stones, shot, game.shotNumber, game.beforeShot || []);
  game.audio.setRumble(0);
  game.audio.setSweeping(false);
  game.sweep.active = false;
  lastShotFrames = shotFrames;
  shotFrames = [];

  const foe = shot.team === 'amber' ? 'azure' : 'amber';
  const removed = houseStonesGone(beforeFull, foe);
  const button = !shot.removed && inHouse(shot) && distToButton(shot) <= 0.3;
  const hitStay = removed >= 1 && !shot.removed && inHouse(shot);
  const guardCover = !shot.removed && inFreeGuardZone(shot) && game.stones.some((s) =>
    s.team === shot.team && !s.removed && inHouse(s) && s.x > shot.x && Math.abs(s.y - shot.y) < 0.62);

  if (rulings.length) banner(rulings[0].text.toUpperCase(), 3);
  else if (removed >= 2) banner('DOUBLE TAKE-OUT!', 2.6);
  else if (button && isHumanTeam(shot.team)) banner('ON THE BUTTON!', 2.4);
  else if (removed >= 1 && isHumanTeam(shot.team)) banner('TAKE-OUT — WHAT A HIT', 2.2);

  if (removed >= 2) say('double');
  else if (removed >= 1) say('takeout');
  else if (button) say('button');
  else if (guardCover) say('guard');
  else if (!shot.removed && inHouse(shot)) say('draw');
  else if (shot.removed || shot.x < SHEET.hogX) say('miss');
  else if (shot.touched) say('contact');

  if (isHumanTeam(shot.team)) {
    earn({
      button, hitStay, double: removed >= 2, guardian: guardCover,
      sweepMaster: sweepSeconds >= 1.6 && !shot.removed && inHouse(shot),
    });
  }

  const solvedNow = isChallengeMode() && !challenge.resolved
    && checkPuzzle(challenge.def, challenge.before, game.stones, shot);
  const notable = removed >= 1 || button || solvedNow;
  const continuation = () => {
    game.delivered = null;
    if (isChallengeMode()) resolveChallengeShot(solvedNow);
    else {
      game.turnIndex += 1;
      nextTurn();
    }
  };
  // Big moments earn an automatic slow-motion replay before play resumes.
  if (notable && lastShotFrames.length > 12 && !game.frozen) startReplay(continuation);
  else continuation();
}

function resolveChallengeShot(solvedNow) {
  const def = challenge.def;
  const stonesLeft = game.order.length - (game.turnIndex + 1);
  if (solvedNow) {
    challenge.resolved = true;
    challenge.solved = true;
    game.celebration = true;
    // Puzzle wins get the victory card (phase match-over); the daily
    // result stays on the sheet with its shareable line.
    game.phase = game.mode === 'puzzle' ? 'match-over' : 'aim';
    game.winner = 'amber';
    game.matchOver = game.mode === 'puzzle';
    game.phaseLabel = game.mode === 'puzzle' ? 'Puzzle solved!' : 'Daily complete!';
    game.aim.prediction = null;
    game.aim.projected = 'SOLVED';
    game.countingStones = scoreEnd(game.stones).stones;
    confetti(120);
    game.audio.score(3);
    if (game.mode === 'puzzle') {
      const streak = markPuzzleSolved(progress, game.selectedPuzzle);
      syncPuzzleHud(challenge.attempts, true);
      refreshPuzzleList();
      banner(`PUZZLE SOLVED — ${def.title.toUpperCase()}`, 3.2);
      say('puzzleSolved');
      earn({ puzzleStreak: streak, perfectPuzzle: challenge.attempts === 1 });
      game.tip = 'N / NEXT for the next puzzle · R to play it again · Esc for the challenge list.';
    } else {
      markDailyDone(progress, def.dateKey);
      game.daily.solved = true;
      game.daily.shareText =
        `Aurora Sheet Daily ${def.dateLabel} — ${def.targetLabel}: SOLVED in ${challenge.attempts} attempt${challenge.attempts > 1 ? 's' : ''}`;
      banner('DAILY COMPLETE!', 3.2);
      game.commentary = game.daily.shareText;
      earn({ dailyDone: true });
      game.tip = 'Daily done. R to run it again · Esc for the menu.';
    }
    return;
  }
  if (stonesLeft > 0) {
    game.turnIndex += 1;
    banner(`${stonesLeft} STONE${stonesLeft > 1 ? 'S' : ''} LEFT — MAKE IT COUNT`, 2.2);
    nextTurn();
    return;
  }
  challenge.resolved = true;
  game.phase = 'aim';
  game.phaseLabel = game.mode === 'puzzle' ? 'Not quite…' : 'Daily missed';
  game.aim.prediction = null;
  game.aim.projected = 'MISSED';
  game.countingStones = scoreEnd(game.stones).stones;
  banner('NOT QUITE — R TO RETRY', 3);
  say('puzzleFail');
  if (game.mode === 'puzzle') {
    markPuzzleFailed(progress);
    syncPuzzleHud(challenge.attempts, false);
    game.tip = `${def.hint}  R retry · N next puzzle · Esc challenge list.`;
  } else {
    game.daily.shareText =
      `Aurora Sheet Daily ${def.dateLabel} — ${def.targetLabel}: MISSED in ${challenge.attempts} attempt${challenge.attempts > 1 ? 's' : ''}`;
    game.commentary = game.daily.shareText;
    game.tip = 'R to retry today\'s sheet · Esc for the menu.';
  }
}

function endTheEnd() {
  const result = scoreEnd(game.stones);
  game.countingStones = result.stones;
  game.phase = 'end-over';
  game.phaseLabel = 'Scoring the end';
  game.endTimer = 3.4;
  const steal = result.team && result.team !== game.match.hammer;
  if (result.blank) {
    banner('BLANK END — HAMMER STAYS', 3.2);
    say('blank');
  } else {
    banner(`${TEAMS[result.team].name} SCORES ${result.points}${steal ? ' — STEAL!' : ''}`, 3.2);
    say(steal ? 'steal' : 'score');
    if (result.team === 'amber' || game.mode === 'hotseat') {
      game.audio.score(result.points);
      confetti(70);
    } else game.audio.cheer();
    if (result.team === 'amber' || game.mode === 'hotseat')
      earn({ steal: Boolean(steal), bigEnd: result.points >= 3 });
  }
  game.pendingResult = result;
}

function settleEnd() {
  const outcome = finishEnd(game.match, game.pendingResult);
  game.countingStones = [];
  maxDeficit = Math.max(maxDeficit, game.match.score.azure - game.match.score.amber);
  if (!outcome.over) {
    if (game.match.extraEnd) banner('TIED — EXTRA END, HAMMER DECIDES', 3);
    else banner(`END ${game.match.end} — ${TEAMS[game.match.hammer].name} HAS THE HAMMER`, 2.8);
    startEnd();
    return;
  }
  game.phase = 'match-over';
  game.phaseLabel = 'Match over';
  game.winner = outcome.winner;
  game.matchOver = true;
  const amberWon = outcome.winner === 'amber';
  game.celebration = amberWon || game.mode === 'hotseat';
  if (game.mode === 'hotseat') {
    banner(`${TEAMS[outcome.winner].name} WINS THE HOTSEAT BATTLE`, 3.6);
    say('win');
    confetti(140);
    game.audio.score(3);
    earn({ hotseatFinished: true });
    game.tip = 'Rematch with AGAIN / Enter · Esc for the menu · V replays the last shot.';
    return;
  }
  if (amberWon) {
    progress.matchesWon += 1;
    saveProgress(progress);
    game.audio.score(3);
    confetti(160);
  } else game.audio.concede();
  earn({ wonMatch: amberWon, comeback: amberWon && maxDeficit >= 3 });
  if (game.mode === 'tournament' && !tournamentRecorded) {
    tournamentRecorded = true;
    const beaten = game.opponent;
    recordResult(game.tournament, amberWon);
    if (game.tournament.champion) {
      progress.tournamentTitles += 1;
      saveProgress(progress);
      banner('AURORA CHAMPION — THE LADDER IS YOURS!', 4);
      say('champion');
      confetti(220);
      earn({ champion: true });
      game.tip = 'Champion! AGAIN / Enter for the trophy screen · Esc for the menu.';
    } else if (amberWon) {
      banner(`${beaten.name.toUpperCase()} BEATEN — ROUND ${game.tournament.round + 1} AWAITS`, 3.6);
      say('win');
      game.tip = 'AGAIN / Enter to meet the next rival · Esc for the menu.';
    } else {
      banner(`${beaten.name.toUpperCase()} HOLDS THE SHEET — RETRY THE ROUND`, 3.6);
      say('lose');
      game.tip = 'AGAIN / Enter to retry this rival · Esc for the menu.';
    }
  } else {
    banner(amberWon ? 'AMBER WINS THE MATCH!' : 'AZURE TAKES THE MATCH', 3.6);
    say(amberWon ? 'win' : 'lose');
    game.tip = 'Rematch with AGAIN / Enter · Esc for the menu · V replays the last shot.';
  }
}

function againAction() {
  if (game.mode === 'puzzle') return startPuzzle(game.selectedPuzzle, (challenge?.attempts || 1) + 1);
  if (game.mode === 'daily') return startDaily((challenge?.attempts || 1) + 1);
  if (game.mode === 'tournament') {
    if (game.tournament?.champion) return goTournament();
    return startMatch('tournament'); // next rival, or retry after a loss
  }
  return startMatch(game.mode === 'hotseat' ? 'hotseat' : 'exhibition');
}
function restartAction() {
  if (game.phase === 'tournament') {
    game.tournament = newTournament();
    return goTournament();
  }
  if (game.mode === 'puzzle' && isChallengeMode())
    return startPuzzle(game.selectedPuzzle, (challenge?.attempts || 1) + 1);
  if (game.mode === 'daily' && isChallengeMode())
    return startDaily((challenge?.attempts || 1) + 1);
  if (isMatchMode() && game.phase !== 'menu') return startMatch(game.mode);
}

// ---- replay -------------------------------------------------------------
function recordFrame() {
  shotFrames.push({
    stones: game.stones.map((s) => ({
      id: s.id, team: s.team, x: s.x, y: s.y, angle: s.angle,
      removed: s.removed, moving: s.moving, flash: s.flash, spin: s.spin,
      vx: s.vx, vy: s.vy, touched: s.touched, delivered: s.delivered,
    })),
    deliveredId: game.delivered?.id ?? null,
    sweep: game.sweep.active,
  });
  if (shotFrames.length > 1200) shotFrames.shift();
}
function applyReplayFrame(index) {
  const frame = replay.frames[Math.min(index, replay.frames.length - 1)];
  game.stones = frame.stones.map((s) => ({ ...s }));
  game.delivered = game.stones.find((s) => s.id === frame.deliveredId) || null;
  game.sweep.active = frame.sweep;
}
// Plays lastShotFrames at 0.45x. With a continuation it is the automatic
// post-shot replay; without one it returns to the current phase (manual).
function startReplay(continuation = null) {
  if (!lastShotFrames.length) return false;
  replay = {
    frames: lastShotFrames,
    index: 0,
    returnPhase: game.phase,
    continuation,
    realStones: game.stones,
    realDelivered: game.delivered,
  };
  game.phase = 'replay';
  game.phaseLabel = 'Slow-motion replay';
  game.replayLabel = 'SLOW-MO REPLAY';
  game.aim.prediction = null;
  applyReplayFrame(0);
  return true;
}
function endReplay() {
  if (!replay) return;
  const { continuation, returnPhase, realStones, realDelivered } = replay;
  replay = null;
  game.stones = realStones;
  game.delivered = realDelivered;
  game.sweep.active = false;
  game.replayLabel = '';
  game.phase = returnPhase;
  if (continuation) continuation();
  else if (game.phase === 'aim') updatePrediction();
}

// ---- particles ----------------------------------------------------------
function confetti(n = 90, rng = Math.random) {
  for (let i = 0; i < n; i++) {
    game.particles.push({
      x: SHEET.teeX + (rng() - 0.5) * 4, y: (rng() - 0.5) * 4,
      vx: (rng() - 0.5) * 1.6, vy: (rng() - 0.5) * 1.6,
      life: 1, size: 2 + rng() * 3.4, confetti: true,
    });
  }
}
function spray(x, y, strength) {
  const n = Math.round(6 + strength * 22);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 0.4 + Math.random() * 1.7 * strength;
    game.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life: 0.9, size: 1.2 + Math.random() * 2.6,
    });
  }
}

// ---- camera -------------------------------------------------------------
function updateCamera(rawDt) {
  const cam = game.camera;
  let mode = 'broadcast', focusX = 11.5, zoom = 1;
  if (['menu', 'tournament', 'puzzles'].includes(game.phase)) {
    mode = 'cover'; focusX = SHEET.teeX; zoom = 1;
  } else if (game.phase === 'sliding' || game.phase === 'replay') {
    mode = 'follow';
    const x = game.delivered?.x ?? SHEET.teeX;
    focusX = clamp(x, 4, SHEET.teeX);
    zoom = 1 + 0.38 * clamp((x - 12) / 6, 0, 1);
  } else if (game.phase === 'end-over' || game.phase === 'match-over') {
    mode = 'house'; focusX = SHEET.teeX; zoom = 1.3;
  }
  const ease = 1 - Math.exp(-rawDt * 3.2);
  cam.mode = mode;
  cam.focusX += (focusX - cam.focusX) * ease;
  cam.zoom += (zoom - cam.zoom) * ease;
  cam.shake = Math.max(0, cam.shake - rawDt * 1.9);
}

// ---- simulation tick ----------------------------------------------------
let lastTime = performance.now();
function tick(now) {
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const dt = game.paused || game.frozen ? 0 : rawDt * (game.fast ? 4.2 : 1.6);

  if (game.banner && now > game.bannerUntil && !game.frozen) {
    const next = bannerQueue.shift();
    if (next) banner(next.text, next.seconds);
    else game.banner = null;
  }

  if (!game.paused && !game.frozen && game.phase === 'replay' && replay) {
    replay.index += rawDt * 60 * 0.45; // slow motion
    if (replay.index >= replay.frames.length - 1) endReplay();
    else applyReplayFrame(Math.floor(replay.index));
  }

  if (dt > 0) {
    if (game.phase === 'ai-thinking') {
      game.aiTimer -= dt;
      if (game.aiTimer <= 0 && game.aiPlan) {
        deliver('azure', game.aiPlan.angle, game.aiPlan.speed, game.aiPlan.spin);
      }
    }
    if (game.phase === 'end-over') {
      game.endTimer -= dt;
      if (game.endTimer <= 0) settleEnd();
    }
    if (game.phase === 'sliding') {
      const shot = game.delivered;
      const humanSweeping = shot && isHumanTeam(shot.team)
        && (game.keys.has(' ') || game.mouse.down) && game.sweep.stamina > 0.02;
      // Rival sweepers work their stone once it slows past their style
      // threshold — aggressive opponents sweep earlier (see modes.js).
      const sweepAt = game.mode === 'tournament'
        ? (currentOpponent(game.tournament)?.sweepAt ?? 1.15) : 1.15;
      const aiSweeping = shot && !isHumanTeam(shot.team)
        && speedOf(shot) < sweepAt && shot.x < SHEET.teeX - 0.4;
      game.sweep.active = Boolean(humanSweeping || aiSweeping);
      if (humanSweeping) {
        game.sweep.stamina = Math.max(0, game.sweep.stamina - dt * 0.30);
        sweepSeconds += rawDt;
        if (!sweepSaid && sweepSeconds > 0.9 && !contactSeen && shot.x > SHEET.hogX) {
          sweepSaid = true;
          say('sweep');
        }
      } else game.sweep.stamina = Math.min(1, game.sweep.stamina + dt * 0.10);
      const events = stepPhysics(game.stones, dt, game.sweep.active && shot ? shot.id : null);
      for (const e of events) {
        game.audio.clack(0.25 + e.strength * 0.75);
        spray(e.x, e.y, e.strength);
        if (e.strength > 0.5) game.camera.shake = Math.min(1, e.strength);
        if (!contactSeen && e.strength > 0.3) { contactSeen = true; say('contact'); }
      }
      if (shot && shot.moving) {
        game.audio.setRumble(speedOf(shot));
        game.audio.setSweeping(game.sweep.active);
        if (game.sweep.active) {
          game.trail.push({
            x: shot.x + 0.42, y: shot.y, life: 1,
            angle: Math.atan2(shot.vy, shot.vx) + (Math.random() - 0.5) * 0.35,
          });
          if (game.trail.length > 260) game.trail.shift();
        }
      }
      recordFrame();
      if (!anyMoving(game.stones)) finishShot();
    }
    for (const s of game.stones) if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 2.4);
    for (const t of game.trail) t.life -= dt * 0.16;
    game.trail = game.trail.filter((t) => t.life > 0);
    for (const p of game.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.94; p.vy *= 0.94;
      p.life -= dt * (p.confetti ? 0.35 : 1.5);
    }
    game.particles = game.particles.filter((p) => p.life > 0);
  }

  if (!game.frozen) updateCamera(rawDt);
  drawGame(ctx, game, now);
  requestAnimationFrame(tick);
}

// ---- input --------------------------------------------------------------
function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * VIEW.w,
    y: (event.clientY - rect.top) / rect.height * VIEW.h,
  };
}
const hitBtn = (p, name) => {
  const r = BUTTONS[name];
  return Boolean(r) && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
};
// Puzzle grid geometry, matching render.js drawPuzzleGrid.
const PUZZLE_TILE_RECTS = PUZZLES.map((_, i) => ({
  x: 60 + (i % 4) * (272 + 24), y: 132 + Math.floor(i / 4) * (132 + 18), w: 272, h: 132,
}));
const AIM_BLOCKERS = ['throwBtn', 'curlUp', 'curlStraight', 'curlDown', 'mute', 'help', 'back', 'replayBtn', 'puzzleNext'];

canvas.addEventListener('mousemove', (event) => {
  const p = canvasPoint(event);
  game.mouse.x = p.x; game.mouse.y = p.y;
  if (game.phase !== 'aim' || challenge?.resolved) return;
  if (AIM_BLOCKERS.some((name) => hitBtn(p, name))) return;
  const w = screenToWorld(p.x, p.y);
  if (Math.abs(w.y) > 3.4) return; // pointer off the sheet: keep the line
  game.aim.angle = clamp(Math.atan2(w.y, Math.max(2, w.x - SHEET.hackX)), -0.16, 0.16);
  updatePrediction();
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  if (game.phase !== 'aim' || challenge?.resolved) return;
  game.aim.speed = clamp(game.aim.speed - Math.sign(event.deltaY) * 0.045, MIN_SPEED, MAX_SPEED);
  updatePrediction();
}, { passive: false });

function throwCurrent() {
  if (game.phase !== 'aim' || challenge?.resolved) return;
  const team = isChallengeMode() ? 'amber' : currentTeam();
  deliver(team, game.aim.angle, game.aim.speed, game.aim.spin);
}

canvas.addEventListener('mousedown', (event) => {
  const p = canvasPoint(event);
  game.mouse.down = true;
  game.audio.ensure();
  if (game.helpOpen) { game.helpOpen = false; return; }
  if (hitBtn(p, 'mute')) {
    game.audio.muted = !game.audio.muted;
    if (game.audio.muted) { game.audio.setRumble(0); game.audio.setSweeping(false); }
    return;
  }
  if (hitBtn(p, 'help')) { game.helpOpen = true; return; }
  if (game.phase === 'replay') { endReplay(); return; } // click skips replay
  if (game.phase !== 'menu' && hitBtn(p, 'back')) { backAction(); return; }
  if (hitBtn(p, 'replayBtn') && game.mode !== 'puzzle'
      && ['end-over', 'match-over'].includes(game.phase)) {
    startReplay();
    return;
  }

  if (game.phase === 'menu') {
    if (hitBtn(p, 'diffClub')) menuDifficulty = 'club';
    else if (hitBtn(p, 'diffPro')) menuDifficulty = 'pro';
    else if (hitBtn(p, 'diffWorld')) menuDifficulty = 'world';
    else if (hitBtn(p, 'ends4')) menuEnds = 4;
    else if (hitBtn(p, 'ends6')) menuEnds = 6;
    else if (hitBtn(p, 'ends8')) menuEnds = 8;
    else if (hitBtn(p, 'menuTournament')) { game.audio.uiClick(); goTournament(); return; }
    else if (hitBtn(p, 'menuPuzzles')) { game.audio.uiClick(); goPuzzles(); return; }
    else if (hitBtn(p, 'menuHotseat')) { game.audio.uiClick(); startMatch('hotseat'); return; }
    else if (hitBtn(p, 'menuDaily')) { game.audio.uiClick(); startDaily(); return; }
    else if (hitBtn(p, 'play')) { game.audio.uiClick(); startMatch('exhibition'); return; }
    else return;
    game.difficulty = menuDifficulty;
    game.difficultyLabel = DIFFICULTY[menuDifficulty].label;
    game.endsChoice = menuEnds;
    game.audio.uiClick();
    return;
  }
  if (game.phase === 'tournament') {
    if (hitBtn(p, 'play') || hitBtn(p, 'again')) {
      game.audio.uiClick();
      if (game.tournament.champion) { game.tournament = newTournament(); goTournament(); }
      else startMatch('tournament');
    }
    return;
  }
  if (game.phase === 'puzzles') {
    if (hitBtn(p, 'puzzleNext') || hitBtn(p, 'play')) {
      game.audio.uiClick();
      startPuzzle(game.selectedPuzzle);
      return;
    }
    const tile = PUZZLE_TILE_RECTS.findIndex((r) =>
      p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
    if (tile >= 0) {
      game.audio.uiClick();
      if (tile === game.selectedPuzzle) startPuzzle(tile);
      else {
        game.selectedPuzzle = tile;
        syncPuzzleHud(0, progress.puzzlesSolved.includes(tile));
      }
    }
    return;
  }
  if (game.phase === 'match-over') {
    if (game.mode === 'puzzle' && hitBtn(p, 'puzzleNext')) { nextUnsolvedPuzzle(); return; }
    if (hitBtn(p, 'again')) { againAction(); return; }
    return;
  }
  if (game.phase === 'aim') {
    if (challenge?.resolved) return;
    if (hitBtn(p, 'curlUp')) game.aim.spin = -0.85;
    else if (hitBtn(p, 'curlStraight')) game.aim.spin = 0;
    else if (hitBtn(p, 'curlDown')) game.aim.spin = 0.85;
    else if (hitBtn(p, 'throwBtn')) { throwCurrent(); return; }
    else return;
    game.audio.uiClick();
    updatePrediction();
  }
});
window.addEventListener('mouseup', () => { game.mouse.down = false; });

window.addEventListener('keydown', (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === ' ') event.preventDefault();
  game.keys.add(key);
  game.audio.ensure();
  const fresh = !event.repeat;
  if (key === 'h' && fresh) game.helpOpen = !game.helpOpen;
  if (key === 'm' && fresh) game.audio.muted = !game.audio.muted;
  if (key === 'p' && fresh) game.paused = !game.paused;
  if (key === 'f' && fresh) game.fast = !game.fast;
  if (game.phase === 'replay') {
    if (fresh && [' ', 'Enter', 'Escape', 'v'].includes(key)) endReplay();
    return;
  }
  if (fresh && (key === 'Escape' || key === 'b')) { backAction(); return; }
  if (fresh && key === 'v' && ['aim', 'end-over', 'match-over'].includes(game.phase)) {
    startReplay();
    return;
  }
  if (fresh && key === 'r' && game.phase !== 'menu') { restartAction(); return; }

  if (game.phase === 'menu') {
    if (!fresh) return;
    if (key === 'Enter' || key === ' ') startMatch('exhibition');
    else if (key === 't') goTournament();
    else if (key === 'c') goPuzzles();
    else if (key === 'x') startMatch('hotseat');
    else if (key === 'd') startDaily();
    return;
  }
  if (game.phase === 'tournament') {
    if (fresh && (key === 'Enter' || key === ' ')) {
      if (game.tournament.champion) { game.tournament = newTournament(); goTournament(); }
      else startMatch('tournament');
    }
    return;
  }
  if (game.phase === 'puzzles') {
    if (!fresh) return;
    const cols = 4;
    if (key === 'ArrowLeft') game.selectedPuzzle = clamp(game.selectedPuzzle - 1, 0, PUZZLES.length - 1);
    else if (key === 'ArrowRight') game.selectedPuzzle = clamp(game.selectedPuzzle + 1, 0, PUZZLES.length - 1);
    else if (key === 'ArrowUp') game.selectedPuzzle = clamp(game.selectedPuzzle - cols, 0, PUZZLES.length - 1);
    else if (key === 'ArrowDown') game.selectedPuzzle = clamp(game.selectedPuzzle + cols, 0, PUZZLES.length - 1);
    else if (/^[1-9]$/.test(key)) game.selectedPuzzle = Number(key) - 1;
    else if (key === '0') game.selectedPuzzle = 9;
    else if (key === 'n') { nextUnsolvedPuzzle(); return; }
    else if (key === 'Enter' || key === ' ') { startPuzzle(game.selectedPuzzle); return; }
    else return;
    syncPuzzleHud(0, progress.puzzlesSolved.includes(game.selectedPuzzle));
    game.audio.uiClick();
    return;
  }
  if (game.phase === 'match-over') {
    if (fresh && key === 'n' && game.mode === 'puzzle') nextUnsolvedPuzzle();
    else if (fresh && key === 'Enter') againAction();
    return;
  }
  if (game.phase === 'end-over') {
    if (fresh && (key === 'Enter' || key === ' ')) settleEnd();
    return;
  }
  if (game.phase !== 'aim') return;
  if (challenge?.resolved) {
    if (fresh && key === 'n' && game.mode === 'puzzle') nextUnsolvedPuzzle();
    else if (fresh && key === 'Enter' && game.mode === 'puzzle' && challenge.solved) nextUnsolvedPuzzle();
    return;
  }
  if (fresh && key === 'n' && game.mode === 'puzzle') { nextUnsolvedPuzzle(); return; }
  if (key === 'ArrowLeft') game.aim.angle = clamp(game.aim.angle - 0.0035, -0.16, 0.16);
  if (key === 'ArrowRight') game.aim.angle = clamp(game.aim.angle + 0.0035, -0.16, 0.16);
  if (key === 'w' || key === 'ArrowUp') game.aim.speed = clamp(game.aim.speed + 0.045, MIN_SPEED, MAX_SPEED);
  if (key === 's' || key === 'ArrowDown') game.aim.speed = clamp(game.aim.speed - 0.045, MIN_SPEED, MAX_SPEED);
  if (key === 'q') game.aim.spin = clamp(game.aim.spin - 0.28, -1, 1);
  if (key === 'e') game.aim.spin = clamp(game.aim.spin + 0.28, -1, 1);
  if (key === '1') game.aim.speed = 1.98;
  if (key === '2') game.aim.speed = 2.23;
  if (key === '3') game.aim.speed = 3.05;
  if (fresh && (key === ' ' || key === 'Enter')) { throwCurrent(); return; }
  updatePrediction();
});
window.addEventListener('keyup', (event) => {
  game.keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key);
});

// ---- staged screenshots -------------------------------------------------
// ?shot=cover|action|challenge|victory renders a real moment from the
// game's own code, frozen, for the entry screenshots. The old names
// aim|takeout|score still work as aliases.
function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function stageMatchScore() {
  game.match = newMatch(6);
  game.match.end = 4;
  game.match.score = { amber: 4, azure: 3 };
  game.match.ends = [{ amber: 2, azure: 0 }, { amber: 0, azure: 2 }, { amber: 2, azure: 1 }];
  game.match.hammer = 'azure';
}
function stageShot(name) {
  const alias = { aim: 'challenge', takeout: 'action', score: 'victory' };
  name = alias[name] || name;
  game.frozen = true;
  game.particles = [];
  game.bannerUntil = performance.now() + 600000;
  if (name === 'cover') {
    goMenu();
    game.frozen = true;
    game.camera = { mode: 'cover', focusX: SHEET.teeX, zoom: 1, shake: 0 };
    game.banner = null;
    game.commentary = 'Five rivals. Twelve puzzles. One sheet of perfect ice.';
  } else if (name === 'action') {
    game.mode = 'exhibition';
    game.opponent = opponentSummary(OPPONENTS[2]); // Sana, draw surgeon
    game.difficulty = 'pro';
    game.difficultyLabel = 'Pro';
    stageMatchScore();
    heroStones();
    game.thrown = { amber: 5, azure: 5 };
    const running = place('amber', SHEET.teeX - 2.6, 0.22, 0.5);
    running.moving = true; running.vx = 1.5; running.vy = 0.04; running.spin = 0.85;
    running.delivered = true;
    game.delivered = running;
    game.phase = 'sliding';
    game.phaseLabel = 'Sweep it!';
    game.sweep.active = true;
    game.sweep.stamina = 0.72;
    for (let i = 0; i < 46; i++) {
      game.trail.push({
        x: running.x - i * 0.085, y: running.y - i * 0.006 + Math.sin(i / 3.2) * 0.05,
        life: 1 - i / 60, angle: (i % 2 ? 0.28 : -0.28),
      });
    }
    game.banner = 'HURRY HARD — SWEEP!';
    game.commentary = pickCommentary('sweep', () => 0);
    game.camera = { mode: 'follow', focusX: running.x, zoom: 1.32, shake: 0.15 };
    game.tip = 'Hold SPACE to sweep — carry it farther, hold the line.';
  } else if (name === 'challenge') {
    startPuzzle(5); // Around the Guard
    game.frozen = true;
    // Verified solve (simulateShot + checkPuzzle grid search): starts
    // wide of the centre guard, curls back late and rests on the
    // button at ~(18.19, -0.26) with no contact — so the prediction
    // line bends around the guard and reads ON THE BUTTON, matching
    // the "score 1, guard untouched" banner. The old -0.045 line
    // clipped the guard and projected CONTACT!.
    game.aim = { angle: -0.067, speed: 2.23, spin: 0.85, prediction: null, projected: '' };
    updatePrediction();
    game.banner = 'AROUND THE GUARD — SCORE 1, GUARD UNTOUCHED';
    game.bannerUntil = performance.now() + 600000;
    game.commentary = PUZZLES[5].hint;
    game.camera = { mode: 'broadcast', focusX: 11.5, zoom: 1, shake: 0 };
  } else if (name === 'victory') {
    game.mode = 'tournament';
    game.tournament = newTournament();
    game.tournament.round = OPPONENTS.length - 1;
    game.tournament.results = [true, true, true, true, true];
    game.tournament.wins = OPPONENTS.length;
    game.tournament.champion = true;
    game.opponent = opponentSummary(OPPONENTS[OPPONENTS.length - 1]);
    game.difficulty = 'world';
    game.difficultyLabel = 'World';
    game.endsChoice = 8;
    game.match = newMatch(8);
    game.match.end = 8;
    game.match.score = { amber: 7, azure: 5 };
    game.match.ends = [
      { amber: 2, azure: 0 }, { amber: 0, azure: 2 }, { amber: 1, azure: 0 },
      { amber: 0, azure: 1 }, { amber: 2, azure: 0 }, { amber: 0, azure: 2 },
      { amber: 1, azure: 0 }, { amber: 1, azure: 0 },
    ];
    game.match.hammer = 'azure';
    game.stones = [];
    place('amber', SHEET.teeX + 0.1, -0.22, 0.8);
    place('amber', SHEET.teeX - 0.62, 0.48, 2.0);
    place('azure', SHEET.teeX + 0.85, 0.62, 1.5);
    place('amber', SHEET.teeX - 2.2, -0.5, 0.2);
    place('azure', SHEET.teeX - 1.4, -1.05, 2.7);
    place('azure', SHEET.teeX + 1.35, -0.8, 1.0);
    game.thrown = { amber: 8, azure: 8 };
    game.countingStones = scoreEnd(game.stones).stones;
    game.phase = 'match-over';
    game.phaseLabel = 'Match over';
    game.winner = 'amber';
    game.matchOver = true;
    game.celebration = true;
    game.replayLabel = 'SLOW-MO REPLAY';
    // No banner: the match-over card already carries the CHAMPION!
    // headline, so a banner would just duplicate it. Short commentary
    // line so it sits comfortably in the broadcast bar.
    game.banner = null;
    game.commentary = pickCommentary('champion', () => 0.34);
    game.camera = { mode: 'house', focusX: SHEET.teeX, zoom: 1.35, shake: 0 };
    game.tip = 'Five rivals beaten. The trophy stays on the Aurora Sheet.';
    confetti(160, seededRng(20261230));
    game.particles.forEach((p) => { p.life = 0.92; });
  } else {
    goMenu();
    game.frozen = true;
  }
}

goMenu();
if (shotMode) {
  document.getElementById('stage').style.padding = '0';
  canvas.style.width = '1280px';
  canvas.style.borderRadius = '0';
  stageShot(shotMode);
}
requestAnimationFrame(tick);
