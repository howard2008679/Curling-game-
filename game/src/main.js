// Aurora Sheet Curling — match flow and input.
// Amber (you) vs Azure (AI skip). Alternate deliveries, sweep your own
// stones, score the end, hammer changes hands, extra end if tied.
import { SHEET, TEAMS, DIFFICULTY, MIN_SPEED, MAX_SPEED, STONES_PER_END, otherTeam } from './config.js';
import { makeStone, releaseStone, stepPhysics, anyMoving, simulateShot, distToButton, inHouse, inFreeGuardZone, speedOf } from './physics.js';
import { scoreEnd, applyShotRules, snapshotSheet, newMatch, finishEnd, throwOrder } from './rules.js';
import { chooseAiShot } from './ai.js';
import { ArenaAudio } from './audio.js';
import { VIEW, BUTTONS, drawGame, screenToWorld } from './render.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');

const game = {
  phase: 'menu', // menu | aim | sliding | ai-thinking | end-over | match-over
  phaseLabel: 'Menu',
  match: newMatch(6),
  stones: [],
  thrown: { amber: 0, azure: 0 },
  order: [], turnIndex: 0,
  aim: { angle: 0, speed: 2.23, spin: 0.8, prediction: null, projected: '' },
  delivered: null, beforeShot: null, shotNumber: 0,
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
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const currentTeam = () => game.order[game.turnIndex];

function banner(text, seconds = 2.6) {
  game.banner = text;
  game.bannerUntil = performance.now() + seconds * 1000;
}

function startMatch() {
  game.match = newMatch(game.endsChoice);
  game.matchOver = false;
  game.winner = null;
  startEnd();
  banner(`END 1 — ${TEAMS[game.match.hammer].name} HAS THE HAMMER`, 3);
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

function nextTurn() {
  if (game.turnIndex >= game.order.length) return endTheEnd();
  const team = currentTeam();
  game.phaseLabel = team === 'amber' ? 'Your stone' : 'Azure stone';
  if (team === 'amber') {
    game.phase = 'aim';
    game.aiPlan = null;
    updatePrediction();
  } else {
    game.phase = 'ai-thinking';
    game.aiTimer = 1.15;
    const left = STONES_PER_END - game.thrown.azure;
    game.aiPlan = chooseAiShot(game.stones, 'azure', left, game.match.hammer, game.difficulty);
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
  if (game.phase !== 'aim') return;
  const sim = simulateShot(game.stones, 'amber', game.aim.angle, game.aim.speed, game.aim.spin);
  game.aim.prediction = sim;
  game.aim.projected = projectedLabel(sim);
}

function deliver(team, angle, speed, spin) {
  game.beforeShot = snapshotSheet(game.stones);
  game.shotNumber = game.turnIndex + 1;
  const stone = releaseStone(team, angle, speed, spin);
  game.stones.push(stone);
  game.delivered = stone;
  game.thrown[team] += 1;
  game.phase = 'sliding';
  game.phaseLabel = team === 'amber' ? 'Sweep it!' : 'Azure stone away';
  game.sweep.stamina = 1;
  game.audio.ensure();
  game.audio.release();
}

function finishShot() {
  const shot = game.delivered;
  const rulings = applyShotRules(game.stones, shot, game.shotNumber, game.beforeShot || []);
  game.audio.setRumble(0);
  game.audio.setSweeping(false);
  game.sweep.active = false;
  if (rulings.length) banner(rulings[0].text.toUpperCase(), 3);
  else if (shot.team === 'amber' && inHouse(shot) && distToButton(shot) < 0.4) banner('ON THE BUTTON!', 2.2);
  else if (shot.touched && shot.team === 'amber') banner('CONTACT — WHAT A HIT', 2);
  game.delivered = null;
  game.turnIndex += 1;
  nextTurn();
}

function endTheEnd() {
  const result = scoreEnd(game.stones);
  game.countingStones = result.stones;
  game.phase = 'end-over';
  game.phaseLabel = 'Scoring the end';
  game.endTimer = 3.4;
  if (result.blank) banner('BLANK END — HAMMER STAYS', 3.2);
  else {
    banner(`${TEAMS[result.team].name} SCORES ${result.points}`, 3.2);
    if (result.team === 'amber') { game.audio.score(result.points); confetti(); }
    else game.audio.cheer();
  }
  game.pendingResult = result;
}

function settleEnd() {
  const outcome = finishEnd(game.match, game.pendingResult);
  game.countingStones = [];
  if (outcome.over) {
    game.phase = 'match-over';
    game.phaseLabel = 'Match over';
    game.winner = outcome.winner;
    game.matchOver = true;
    if (outcome.winner === 'amber') { game.audio.score(3); confetti(160); }
    else game.audio.concede();
  } else {
    if (game.match.extraEnd) banner('TIED — EXTRA END, HAMMER DECIDES', 3);
    else banner(`END ${game.match.end} — ${TEAMS[game.match.hammer].name} HAS THE HAMMER`, 2.8);
    startEnd();
  }
}

function confetti(n = 90) {
  for (let i = 0; i < n; i++) {
    game.particles.push({
      x: SHEET.teeX + (Math.random() - 0.5) * 4, y: (Math.random() - 0.5) * 4,
      vx: (Math.random() - 0.5) * 1.6, vy: (Math.random() - 0.5) * 1.6,
      life: 1, size: 2 + Math.random() * 3.4, confetti: true,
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

// ---- simulation tick --------------------------------------------------
let lastTime = performance.now();
function tick(now) {
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const dt = game.paused || game.frozen ? 0 : rawDt * (game.fast ? 4.2 : 1.6); // brisk match pace

  if (game.banner && now > game.bannerUntil && !game.frozen) game.banner = null;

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
      const playerSweeping = shot && shot.team === 'amber'
        && (game.keys.has(' ') || game.mouse.down) && game.sweep.stamina > 0.02;
      // The Azure sweepers work their own stone when it is light.
      const aiSweeping = shot && shot.team === 'azure' && speedOf(shot) < 1.15 && shot.x < SHEET.teeX - 0.4;
      game.sweep.active = Boolean(playerSweeping || aiSweeping);
      if (playerSweeping) game.sweep.stamina = Math.max(0, game.sweep.stamina - dt * 0.30);
      else game.sweep.stamina = Math.min(1, game.sweep.stamina + dt * 0.10);
      const events = stepPhysics(game.stones, dt, game.sweep.active && shot ? shot.id : null);
      for (const e of events) {
        game.audio.clack(0.25 + e.strength * 0.75);
        spray(e.x, e.y, e.strength);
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

  drawGame(ctx, game, now);
  requestAnimationFrame(tick);
}

// ---- input ------------------------------------------------------------
function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * VIEW.w,
    y: (event.clientY - rect.top) / rect.height * VIEW.h,
  };
}
const hit = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

canvas.addEventListener('mousemove', (event) => {
  const p = canvasPoint(event);
  game.mouse.x = p.x; game.mouse.y = p.y;
  if (game.phase === 'aim' && p.y > 150 && p.y < 490) {
    const w = screenToWorld(p.x, p.y);
    game.aim.angle = clamp(Math.atan2(w.y, Math.max(2, w.x - SHEET.hackX)), -0.16, 0.16);
    updatePrediction();
  }
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  if (game.phase !== 'aim') return;
  game.aim.speed = clamp(game.aim.speed - Math.sign(event.deltaY) * 0.045, MIN_SPEED, MAX_SPEED);
  updatePrediction();
}, { passive: false });

canvas.addEventListener('mousedown', (event) => {
  const p = canvasPoint(event);
  game.mouse.down = true;
  game.audio.ensure();
  if (game.helpOpen) { game.helpOpen = false; return; }
  if (hit(p, BUTTONS.mute)) {
    game.audio.muted = !game.audio.muted;
    if (game.audio.muted) { game.audio.setRumble(0); game.audio.setSweeping(false); }
    return;
  }
  if (hit(p, BUTTONS.help)) { game.helpOpen = true; return; }
  if (game.phase === 'menu') {
    if (hit(p, BUTTONS.diffClub)) game.difficulty = 'club';
    else if (hit(p, BUTTONS.diffPro)) game.difficulty = 'pro';
    else if (hit(p, BUTTONS.diffWorld)) game.difficulty = 'world';
    else if (hit(p, BUTTONS.ends4)) game.endsChoice = 4;
    else if (hit(p, BUTTONS.ends6)) game.endsChoice = 6;
    else if (hit(p, BUTTONS.ends8)) game.endsChoice = 8;
    else if (hit(p, BUTTONS.play)) {
      game.difficultyLabel = DIFFICULTY[game.difficulty].label;
      game.audio.uiClick();
      startMatch();
    }
    return;
  }
  if (game.phase === 'match-over' && hit(p, BUTTONS.again)) { startMatch(); return; }
  if (game.phase === 'aim') {
    if (hit(p, BUTTONS.curlUp)) game.aim.spin = -0.85;
    else if (hit(p, BUTTONS.curlStraight)) game.aim.spin = 0;
    else if (hit(p, BUTTONS.curlDown)) game.aim.spin = 0.85;
    else if (hit(p, BUTTONS.throwBtn)) {
      deliver('amber', game.aim.angle, game.aim.speed, game.aim.spin);
      return;
    } else return;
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
  if (key === 'h') game.helpOpen = !game.helpOpen;
  if (key === 'm') game.audio.muted = !game.audio.muted;
  if (key === 'p') game.paused = !game.paused;
  if (key === 'f') game.fast = !game.fast;
  if (key === 'r' && game.phase !== 'menu') startMatch();
  if (game.phase === 'menu' && (key === 'Enter' || key === ' ')) {
    game.difficultyLabel = DIFFICULTY[game.difficulty].label;
    startMatch();
    return;
  }
  if (game.phase === 'match-over' && key === 'Enter') startMatch();
  if (game.phase !== 'aim') return;
  if (key === 'ArrowLeft') game.aim.angle = clamp(game.aim.angle - 0.0035, -0.16, 0.16);
  if (key === 'ArrowRight') game.aim.angle = clamp(game.aim.angle + 0.0035, -0.16, 0.16);
  if (key === 'w' || key === 'ArrowUp') game.aim.speed = clamp(game.aim.speed + 0.045, MIN_SPEED, MAX_SPEED);
  if (key === 's' || key === 'ArrowDown') game.aim.speed = clamp(game.aim.speed - 0.045, MIN_SPEED, MAX_SPEED);
  if (key === 'q') game.aim.spin = clamp(game.aim.spin - 0.28, -1, 1);
  if (key === 'e') game.aim.spin = clamp(game.aim.spin + 0.28, -1, 1);
  if (key === '1') game.aim.speed = 1.98;
  if (key === '2') game.aim.speed = 2.23;
  if (key === '3') game.aim.speed = 3.05;
  if (key === ' ' || key === 'Enter') {
    deliver('amber', game.aim.angle, game.aim.speed, game.aim.spin);
    return;
  }
  updatePrediction();
});
window.addEventListener('keyup', (event) => {
  game.keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key);
});

// ---- staged screenshots ------------------------------------------------
// ?shot=cover|aim|takeout|score renders a real mid-match moment from
// the game's own code, frozen, for the entry screenshots.
function place(team, x, y, angle = 0.6) {
  const s = makeStone(team, x, y);
  s.angle = angle;
  game.stones.push(s);
  return s;
}
function stageShot(name) {
  game.match = newMatch(6);
  game.match.end = 4;
  game.match.score = { amber: 4, azure: 3 };
  game.match.ends = [{ amber: 2, azure: 0 }, { amber: 0, azure: 2 }, { amber: 2, azure: 1 }];
  game.match.hammer = 'azure';
  game.difficultyLabel = 'Pro';
  game.frozen = true;
  game.stones = [];
  if (name === 'cover' || name === 'takeout') {
    place('azure', SHEET.teeX + 0.18, -0.42, 0.9);
    place('amber', SHEET.teeX - 0.55, 0.55, 2.2);
    place('azure', SHEET.teeX + 0.95, 0.72, 1.4);
    place('amber', SHEET.teeX - 2.35, -0.30, 0.3); // guard
    place('azure', SHEET.teeX - 2.9, 0.85, 2.8);   // guard
    place('amber', SHEET.teeX + 1.25, -0.95, 1.1);
    game.thrown = { amber: 5, azure: 5 };
    const running = place('amber', SHEET.teeX - 3.4, 0.18, 0.5);
    running.moving = true; running.vx = 1.35; running.vy = 0.05; running.spin = 0.8;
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
    game.banner = name === 'cover' ? 'HURRY HARD — SWEEP!' : 'TAKE-OUT WEIGHT!';
    if (name === 'takeout') {
      running.x = SHEET.teeX - 1.35; running.y = -0.28; running.vx = 2.6;
      spray(SHEET.teeX, -0.35, 1);
      game.particles.forEach((p) => { p.life = 0.95; });
    }
  } else if (name === 'aim') {
    game.match.hammer = 'amber';
    place('azure', SHEET.teeX + 0.30, 0.35, 1.2);
    place('amber', SHEET.teeX - 0.85, -0.75, 2.4);
    place('azure', SHEET.teeX - 2.5, 0.55, 0.4);
    place('amber', SHEET.teeX + 1.05, -0.55, 1.8);
    place('azure', SHEET.teeX - 3.3, -0.95, 2.9);
    game.thrown = { amber: 7, azure: 8 };
    game.phase = 'aim';
    game.phaseLabel = 'Last stone — hammer';
    game.aim = { angle: -0.028, speed: 2.23, spin: 0.85, prediction: null, projected: '' };
    game.banner = 'LAST STONE — DRAW FOR THE WIN';
    updatePrediction();
  } else if (name === 'score') {
    place('amber', SHEET.teeX + 0.10, -0.22, 0.8);
    place('amber', SHEET.teeX - 0.62, 0.48, 2.0);
    place('azure', SHEET.teeX + 0.85, 0.62, 1.5);
    place('amber', SHEET.teeX - 2.2, -0.5, 0.2);
    place('azure', SHEET.teeX - 1.4, -1.05, 2.7);
    place('azure', SHEET.teeX + 1.35, -0.8, 1.0);
    game.thrown = { amber: 8, azure: 8 };
    const result = scoreEnd(game.stones);
    game.countingStones = result.stones;
    game.phase = 'end-over';
    game.phaseLabel = 'Scoring the end';
    game.banner = 'AMBER SCORES 2 — END 4';
    confetti(70);
    game.particles.forEach((p) => { p.life = 0.9; });
  }
}

if (shotMode) {
  document.getElementById('stage').style.padding = '0';
  canvas.style.width = '1280px';
  canvas.style.borderRadius = '0';
  stageShot(shotMode);
}
requestAnimationFrame(tick);
