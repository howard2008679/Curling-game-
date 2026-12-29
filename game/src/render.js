// Canvas rendering: arena, pebbled ice, house, stones, sweepers and
// their brush trail, scoreboard, shot controls and the house camera.
// Everything is drawn from code — the game ships no image files.
import { SHEET, TEAMS, WEIGHTS, MIN_SPEED, MAX_SPEED, STONES_PER_END } from './config.js';
import { distToButton, inHouse } from './physics.js';
import { lyingShot } from './rules.js';

export const VIEW = { w: 1280, h: 800, sheetX: 46, sheetY: 318, scaleX: 54, scaleY: 60 };
export const worldToScreen = (x, y) => ({
  x: VIEW.sheetX + (x + 0.4) * VIEW.scaleX,
  y: VIEW.sheetY + y * VIEW.scaleY,
});
export const screenToWorld = (px, py) => ({
  x: (px - VIEW.sheetX) / VIEW.scaleX - 0.4,
  y: (py - VIEW.sheetY) / VIEW.scaleY,
});
const stonePx = SHEET.stoneRadius * 56;

export const BUTTONS = {
  throwBtn: { x: 516, y: 694, w: 392, h: 58 },
  curlUp: { x: 516, y: 624, w: 124, h: 42 },
  curlStraight: { x: 650, y: 624, w: 124, h: 42 },
  curlDown: { x: 784, y: 624, w: 124, h: 42 },
  mute: { x: 1136, y: 18, w: 44, h: 44 },
  help: { x: 1188, y: 18, w: 44, h: 44 },
  play: { x: 490, y: 548, w: 300, h: 64 },
  diffClub: { x: 430, y: 452, w: 130, h: 46 },
  diffPro: { x: 575, y: 452, w: 130, h: 46 },
  diffWorld: { x: 720, y: 452, w: 130, h: 46 },
  ends4: { x: 500, y: 508, w: 80, h: 34 },
  ends6: { x: 595, y: 508, w: 80, h: 34 },
  ends8: { x: 690, y: 508, w: 80, h: 34 },
  again: { x: 490, y: 600, w: 300, h: 58 },
};

const FONT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
function text(ctx, str, x, y, size, color = '#e2e8f0', align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function panel(ctx, x, y, w, h, fill = 'rgba(10,18,36,0.88)') {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 16);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(148,197,255,0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
function button(ctx, r, label, opts = {}) {
  const { active = false, primary = false, disabled = false } = opts;
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, 12);
  const grad = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
  if (primary && !disabled) { grad.addColorStop(0, '#fbbf24'); grad.addColorStop(1, '#d97706'); }
  else if (active) { grad.addColorStop(0, '#155e75'); grad.addColorStop(1, '#0e7490'); }
  else { grad.addColorStop(0, 'rgba(30,48,80,0.95)'); grad.addColorStop(1, 'rgba(15,28,52,0.95)'); }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = active ? '#67e8f9' : 'rgba(148,197,255,0.35)';
  ctx.lineWidth = active ? 2.5 : 1.5;
  ctx.stroke();
  text(ctx, label, r.x + r.w / 2, r.y + r.h / 2 + 1, primary ? 24 : 17,
    primary && !disabled ? '#451a03' : disabled ? '#64748b' : '#e0f2fe', 'center', 800);
}

// ---- pre-rendered ice -------------------------------------------------
let iceCache = null;
function iceTexture() {
  if (iceCache) return iceCache;
  const c = document.createElement('canvas');
  c.width = VIEW.w; c.height = 500;
  const g = c.getContext('2d');
  const top = worldToScreen(-0.4, -SHEET.halfWidth).y - 160;
  const sheetTop = worldToScreen(0, -SHEET.halfWidth).y - top;
  const sheetH = SHEET.halfWidth * 2 * VIEW.scaleY;
  const grad = g.createLinearGradient(0, sheetTop, 0, sheetTop + sheetH);
  grad.addColorStop(0, '#dceefb'); grad.addColorStop(0.5, '#f2f9ff'); grad.addColorStop(1, '#d4e9f8');
  g.fillStyle = grad;
  g.fillRect(VIEW.sheetX - 8, sheetTop - 6, 22 * VIEW.scaleX + 16, sheetH + 12);
  // Pebble: thousands of frozen droplets catch the light.
  let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 5200; i++) {
    const x = VIEW.sheetX + rnd() * 22 * VIEW.scaleX;
    const y = sheetTop + rnd() * sheetH;
    g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(147,197,253,0.28)';
    g.beginPath(); g.arc(x, y, 0.8 + rnd() * 1.5, 0, 7); g.fill();
  }
  // Skate scratches and old brush polish.
  g.strokeStyle = 'rgba(125,180,230,0.20)';
  for (let i = 0; i < 90; i++) {
    const x = VIEW.sheetX + rnd() * 22 * VIEW.scaleX, y = sheetTop + rnd() * sheetH;
    g.lineWidth = 0.8 + rnd();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + 30 + rnd() * 120, y + (rnd() - 0.5) * 14); g.stroke();
  }
  const X = (wx) => worldToScreen(wx, 0).x;
  const midY = sheetTop + sheetH / 2;
  // Free guard zone tint.
  g.fillStyle = 'rgba(251,191,36,0.13)';
  g.fillRect(X(SHEET.hogX), sheetTop, X(SHEET.teeX) - X(SHEET.hogX), sheetH);
  // House rings.
  const tee = { x: X(SHEET.teeX), y: midY };
  const rings = [['#1d4ed8', 1.83], ['#f8fafc', 1.22], ['#e11d48', 0.61], ['#f8fafc', 0.15]];
  for (const [color, r] of rings) {
    g.beginPath();
    g.ellipse(tee.x, tee.y, r * VIEW.scaleX, r * VIEW.scaleY, 0, 0, 7);
    g.fillStyle = color; g.globalAlpha = color === '#f8fafc' ? 0.96 : 0.88; g.fill(); g.globalAlpha = 1;
    g.strokeStyle = 'rgba(15,40,80,0.35)'; g.lineWidth = 2; g.stroke();
  }
  g.beginPath(); g.arc(tee.x, tee.y, 5, 0, 7); g.fillStyle = '#e11d48'; g.fill();
  // Lines: centre, tee, hog, back.
  const line = (x, color, w) => { g.fillStyle = color; g.fillRect(X(x) - w / 2, sheetTop, w, sheetH); };
  g.fillStyle = 'rgba(30,90,160,0.55)';
  g.fillRect(VIEW.sheetX, midY - 1.5, 22 * VIEW.scaleX, 3);
  line(SHEET.teeX, 'rgba(30,90,160,0.7)', 3);
  line(SHEET.hogX, 'rgba(225,29,72,0.85)', 7);
  line(SHEET.backX, 'rgba(225,29,72,0.85)', 5);
  line(2.6, 'rgba(30,90,160,0.5)', 3); // near hog line
  // Hacks.
  for (const dy of [-0.28, 0.28]) {
    g.fillStyle = '#334155';
    g.beginPath(); g.roundRect(X(SHEET.hackX) - 16, midY + dy * VIEW.scaleY - 6, 32, 12, 5); g.fill();
  }
  text(g, 'HOG LINE', X(SHEET.hogX), sheetTop + 16, 13, 'rgba(190,18,60,0.9)', 'center', 800);
  text(g, 'FREE GUARD ZONE', (X(SHEET.hogX) + X(SHEET.teeX)) / 2, sheetTop + sheetH - 15, 13, 'rgba(146,64,14,0.75)', 'center', 800);
  text(g, 'BACK LINE', X(SHEET.backX), sheetTop + 16, 12, 'rgba(190,18,60,0.85)', 'center', 800);
  iceCache = { canvas: c, top };
  return iceCache;
}

// ---- pieces -----------------------------------------------------------
function drawStone(ctx, s, opts = {}) {
  const p = worldToScreen(s.x, s.y);
  const r = stonePx * (opts.scale || 1);
  ctx.beginPath();
  ctx.ellipse(p.x + 3, p.y + 5, r * 0.98, r * 0.82, 0, 0, 7);
  ctx.fillStyle = 'rgba(15,45,90,0.30)'; ctx.fill();
  const body = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.15, p.x, p.y, r);
  body.addColorStop(0, '#f8fafc'); body.addColorStop(0.55, '#cbd5e1'); body.addColorStop(1, '#7d8ea3');
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fillStyle = body; ctx.fill();
  ctx.strokeStyle = 'rgba(51,65,85,0.65)'; ctx.lineWidth = 1.6; ctx.stroke();
  // Striking band in team colours.
  ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.78, 0, 7);
  ctx.strokeStyle = TEAMS[s.team].main; ctx.lineWidth = r * 0.30; ctx.stroke();
  ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.60, 0, 7);
  ctx.fillStyle = '#e8eef5'; ctx.fill();
  // Handle, rotated by the stone's own turn.
  ctx.save();
  ctx.translate(p.x, p.y); ctx.rotate(s.angle);
  ctx.fillStyle = TEAMS[s.team].deep;
  ctx.beginPath(); ctx.roundRect(-r * 0.52, -r * 0.16, r * 1.04, r * 0.32, r * 0.16); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, r * 0.20, 0, 7); ctx.fillStyle = TEAMS[s.team].light; ctx.fill();
  ctx.restore();
  if (s.flash > 0) {
    ctx.beginPath(); ctx.arc(p.x, p.y, r + 4 + (1 - s.flash) * 10, 0, 7);
    ctx.strokeStyle = `rgba(255,255,255,${s.flash * 0.8})`; ctx.lineWidth = 3; ctx.stroke();
  }
  if (opts.counting) {
    const pulse = 1 + Math.sin(performance.now() / 220) * 0.10;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 1.45 * pulse, 0, 7);
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3.5;
    ctx.setLineDash([7, 6]); ctx.stroke(); ctx.setLineDash([]);
  }
}

function drawCurler(ctx, x, y, team, pose, now) {
  // Stylised top-down curler: body, head, sliding leg, broom.
  const p = worldToScreen(x, y);
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.beginPath(); ctx.ellipse(2, 5, 17, 12, 0, 0, 7); ctx.fillStyle = 'rgba(15,45,90,0.28)'; ctx.fill();
  ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-4, 4); ctx.lineTo(pose === 'deliver' ? -30 : -18, pose === 'deliver' ? 16 : 20); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(2, 6); ctx.lineTo(16, 18); ctx.stroke();
  const body = ctx.createRadialGradient(-4, -6, 3, 0, 0, 17);
  body.addColorStop(0, TEAMS[team].light); body.addColorStop(1, TEAMS[team].deep);
  ctx.beginPath(); ctx.ellipse(0, 0, 15, 12.5, -0.4, 0, 7); ctx.fillStyle = body; ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.beginPath(); ctx.arc(9, -8, 7.5, 0, 7); ctx.fillStyle = '#f2c79b'; ctx.fill();
  ctx.beginPath(); ctx.arc(9, -9.5, 7.5, Math.PI * 0.95, Math.PI * 2.05); ctx.fillStyle = TEAMS[team].deep; ctx.fill();
  ctx.restore();
}

function drawSweeper(ctx, stone, side, team, now, active) {
  const bob = Math.sin(now / 55 + side * 2.1) * (active ? 0.16 : 0.05);
  const x = stone.x + 0.16, y = stone.y + side * 0.66;
  drawCurler(ctx, x, y, team, 'sweep', now);
  const p = worldToScreen(x, y);
  const brush = worldToScreen(stone.x + 0.42 + bob, stone.y + side * 0.13);
  ctx.strokeStyle = '#92400e'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(p.x + 8, p.y - 4); ctx.lineTo(brush.x, brush.y); ctx.stroke();
  ctx.save(); ctx.translate(brush.x, brush.y); ctx.rotate(0.5 + bob * 2.4);
  ctx.fillStyle = active ? '#f59e0b' : '#b45309';
  ctx.beginPath(); ctx.roundRect(-16, -5, 32, 10, 4); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = -3; i <= 3; i++) ctx.fillRect(i * 4.4 - 1, 4, 2, 6);
  ctx.restore();
}

function drawArena(ctx, now) {
  const bg = ctx.createLinearGradient(0, 0, 0, VIEW.h);
  bg.addColorStop(0, '#050b1d'); bg.addColorStop(0.45, '#0a1730'); bg.addColorStop(1, '#040814');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  // Aurora ribbons over the arena — the rink's namesake.
  for (let band = 0; band < 3; band++) {
    ctx.beginPath();
    for (let x = 0; x <= VIEW.w; x += 16) {
      const y = 26 + band * 22 + Math.sin(x / 210 + now / 2600 + band * 1.7) * 15;
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = ['rgba(52,255,190,0.20)', 'rgba(56,189,248,0.16)', 'rgba(167,139,250,0.13)'][band];
    ctx.lineWidth = 15 - band * 3.5; ctx.lineCap = 'round'; ctx.stroke();
  }
  // Crowd speckle in the stands.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 700; i++) {
    const x = rnd() * VIEW.w;
    const y = rnd() < 0.72 ? 96 + rnd() * 58 : 462 + rnd() * 12;
    ctx.fillStyle = `hsla(${Math.floor(rnd() * 360)},45%,${52 + rnd() * 26}%,0.55)`;
    ctx.beginPath(); ctx.arc(x, y, 2.1, 0, 7); ctx.fill();
  }
  // Advertising boards along the sheet.
  const ads = ['AURORA ICE', 'FROST & CO', 'NORTHLIGHT', 'PEBBLE & SONS', 'GLACIER AIR'];
  ads.forEach((ad, i) => {
    const x = 46 + i * 240;
    panel(ctx, x, 128, 228, 34, i % 2 ? 'rgba(8,47,73,0.92)' : 'rgba(30,27,75,0.92)');
    text(ctx, ad, x + 114, 146, 17, i % 2 ? '#7dd3fc' : '#c4b5fd', 'center', 800);
  });
}

function drawHud(ctx, game) {
  const m = game.match;
  panel(ctx, 46, 14, 1188, 76);
  text(ctx, 'AURORA SHEET', 70, 42, 27, '#f0f9ff', 'left', 900);
  text(ctx, 'C U R L I N G', 72, 68, 13, '#7dd3fc', 'left', 700);
  // Score bug.
  const bug = (team, x) => {
    const t = TEAMS[team];
    ctx.beginPath(); ctx.roundRect(x, 26, 190, 52, 12);
    ctx.fillStyle = 'rgba(15,28,52,0.95)'; ctx.fill();
    ctx.strokeStyle = t.main; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(x + 26, 52, 13, 0, 7); ctx.fillStyle = t.main; ctx.fill();
    text(ctx, t.name, x + 48, 52, 19, '#f8fafc', 'left', 800);
    text(ctx, String(m.score[team]), x + 168, 53, 34, t.light, 'center', 900);
    if (m.hammer === team) text(ctx, 'HAMMER', x + 95, 20, 11, '#facc15', 'center', 900);
  };
  bug('amber', 380); bug('azure', 710);
  text(ctx, '—', 640, 52, 26, '#94a3b8', 'center', 800);
  text(ctx, m.extraEnd ? 'EXTRA END' : `END ${Math.min(m.end, m.endsTotal)} / ${m.endsTotal}`, 990, 40, 21, '#f0f9ff', 'center', 900);
  text(ctx, `${game.difficultyLabel} AI · ${game.phaseLabel}`, 1012, 66, 12.5, '#94a3b8', 'center', 600);
  button(ctx, BUTTONS.mute, game.audio.muted ? '✕' : '♪', { active: !game.audio.muted });
  button(ctx, BUTTONS.help, '?');
}

function drawScorecard(ctx, game) {
  const m = game.match;
  panel(ctx, 46, 478, 400, 306);
  text(ctx, 'SCORECARD', 70, 506, 17, '#7dd3fc', 'left', 900);
  const cols = Math.max(m.endsTotal, m.ends.length);
  const cw = Math.min(32, 238 / cols);
  for (let i = 0; i < cols; i++) {
    const x = 166 + i * cw;
    text(ctx, String(i + 1), x + cw / 2, 506, 14, i + 1 === m.end && !game.matchOver ? '#facc15' : '#94a3b8', 'center', 800);
    for (const [row, team] of [[0, 'amber'], [1, 'azure']]) {
      const y = 538 + row * 40;
      ctx.beginPath(); ctx.roundRect(x + 2, y - 16, cw - 4, 32, 7);
      ctx.fillStyle = i + 1 === m.end && !game.matchOver ? 'rgba(250,204,21,0.16)' : 'rgba(30,48,80,0.55)';
      ctx.fill();
      const v = m.ends[i]?.[team];
      text(ctx, v === undefined ? '·' : String(v), x + cw / 2, y + 1, 18,
        v > 0 ? TEAMS[team].light : '#64748b', 'center', 800);
    }
  }
  for (const [row, team] of [[0, 'amber'], [1, 'azure']]) {
    const y = 538 + row * 40;
    ctx.beginPath(); ctx.arc(84, y, 10, 0, 7); ctx.fillStyle = TEAMS[team].main; ctx.fill();
    text(ctx, TEAMS[team].short, 102, y + 1, 15, '#e2e8f0', 'left', 800);
    text(ctx, String(m.score[team]), 424, y + 1, 24, TEAMS[team].light, 'center', 900);
  }
  text(ctx, 'TOT', 424, 506, 13, '#94a3b8', 'center', 800);
  // Stones remaining this end.
  text(ctx, 'STONES LEFT', 70, 640, 13, '#94a3b8', 'left', 800);
  for (const [row, team] of [[0, 'amber'], [1, 'azure']]) {
    const y = 668 + row * 34;
    text(ctx, TEAMS[team].name, 70, y, 14, TEAMS[team].light, 'left', 800);
    for (let i = 0; i < STONES_PER_END; i++) {
      const thrown = game.thrown[team] > i;
      ctx.beginPath(); ctx.arc(168 + i * 31, y, 11, 0, 7);
      ctx.fillStyle = thrown ? 'rgba(71,85,105,0.35)' : TEAMS[team].main; ctx.fill();
      ctx.strokeStyle = 'rgba(226,232,240,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
      if (!thrown) { ctx.beginPath(); ctx.arc(168 + i * 31, y, 4.5, 0, 7); ctx.fillStyle = '#f8fafc'; ctx.fill(); }
    }
  }
  const lying = lyingShot(game.stones);
  const msg = lying
    ? `${TEAMS[lying.team].name} lying ${lying.counting} · shot stone ${(lying.distance * 100).toFixed(0)} cm from button`
    : 'House is empty — first counter takes shot';
  text(ctx, msg, 70, 752, 15.5, '#e0f2fe', 'left', 700);
}

function drawShotPanel(ctx, game) {
  panel(ctx, 462, 478, 462, 306);
  const aiming = game.phase === 'aim';
  const sliding = game.phase === 'sliding';
  text(ctx, aiming ? 'YOUR SHOT — CALL THE WEIGHT' : sliding ? 'STONE AWAY' : 'SHOT PANEL', 486, 506, 17, '#7dd3fc', 'left', 900);
  const speed = sliding && game.delivered ? Math.hypot(game.delivered.vx, game.delivered.vy) : game.aim.speed;
  const weight = [...WEIGHTS].reverse().find((w) => speed >= w.speed - 0.14) || WEIGHTS[0];
  text(ctx, sliding ? 'RUNNING' : weight.name.toUpperCase(), 486, 540, 30, '#fde68a', 'left', 900);
  text(ctx, sliding ? `${(speed * 3.6).toFixed(1)} km/h` : `${(speed * 3.6).toFixed(1)} km/h · ${weight.hint}`, 900, 542, 14.5, '#cbd5e1', 'right', 600);
  // Weight meter with named zones.
  const mx = 486, mw = 414, my = 566;
  const zoneColors = ['#38bdf8', '#34d399', '#facc15', '#fb923c', '#f43f5e'];
  WEIGHTS.forEach((w, i) => {
    const lo = i === 0 ? MIN_SPEED : (WEIGHTS[i - 1].speed + w.speed) / 2;
    const hi = i === WEIGHTS.length - 1 ? MAX_SPEED : (w.speed + WEIGHTS[i + 1].speed) / 2;
    const x0 = mx + (lo - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) * mw;
    const x1 = mx + (hi - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) * mw;
    ctx.fillStyle = zoneColors[i]; ctx.globalAlpha = 0.75;
    ctx.fillRect(x0, my, x1 - x0 - 2, 16); ctx.globalAlpha = 1;
    text(ctx, w.name, (x0 + x1) / 2, my + 30, 12.5, '#cbd5e1', 'center', 700);
  });
  const needleX = mx + (Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed)) - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) * mw;
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath(); ctx.moveTo(needleX, my - 8); ctx.lineTo(needleX - 7, my - 20); ctx.lineTo(needleX + 7, my - 20); ctx.closePath(); ctx.fill();
  ctx.fillRect(needleX - 1.5, my - 6, 3, 26);
  // Curl selector.
  button(ctx, BUTTONS.curlUp, '↺ CURL ↑', { active: game.aim.spin < -0.15, disabled: !aiming });
  button(ctx, BUTTONS.curlStraight, 'STRAIGHT', { active: Math.abs(game.aim.spin) <= 0.15, disabled: !aiming });
  button(ctx, BUTTONS.curlDown, 'CURL ↓ ↻', { active: game.aim.spin > 0.15, disabled: !aiming });
  // Sweep stamina.
  text(ctx, 'SWEEP', 486, 682, 12.5, '#94a3b8', 'left', 800);
  ctx.beginPath(); ctx.roundRect(548, 675, 352, 13, 6); ctx.fillStyle = 'rgba(30,48,80,0.9)'; ctx.fill();
  ctx.beginPath(); ctx.roundRect(548, 675, 352 * game.sweep.stamina, 13, 6);
  ctx.fillStyle = game.sweep.active ? '#facc15' : '#38bdf8'; ctx.fill();
  if (aiming) button(ctx, BUTTONS.throwBtn, 'DELIVER  ·  SPACE', { primary: true });
  else if (sliding) button(ctx, BUTTONS.throwBtn, game.sweep.active ? 'SWEEPING!  HURRY HARD!' : 'HOLD TO SWEEP', { primary: game.sweep.active });
  else button(ctx, BUTTONS.throwBtn, game.phaseLabel.toUpperCase(), { disabled: true });
}

function drawHouseCam(ctx, game) {
  panel(ctx, 940, 478, 294, 306);
  text(ctx, 'HOUSE CAM', 964, 506, 17, '#7dd3fc', 'left', 900);
  const cx = 1087, cy = 622, scale = 52;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(958, 524, 258, 196, 12); ctx.clip();
  ctx.fillStyle = '#e8f4fd'; ctx.fillRect(958, 524, 258, 196);
  const rings = [['#1d4ed8', 1.83], ['#f8fafc', 1.22], ['#e11d48', 0.61], ['#f8fafc', 0.15]];
  for (const [color, r] of rings) {
    ctx.beginPath(); ctx.arc(cx, cy, r * scale, 0, 7);
    ctx.fillStyle = color; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = 'rgba(30,90,160,0.6)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(958, cy); ctx.lineTo(1216, cy); ctx.moveTo(cx, 524); ctx.lineTo(cx, 720); ctx.stroke();
  for (const s of game.stones) {
    if (s.removed) continue;
    const x = cx + (s.x - SHEET.teeX) * scale, y = cy + s.y * scale;
    if (x < 940 || x > 1234 || y < 506 || y > 738) continue;
    const fake = { ...s, x: SHEET.teeX + (x - worldToScreen(SHEET.teeX, 0).x) / VIEW.scaleX, y: (y - VIEW.sheetY) / VIEW.scaleY };
    // Draw directly in cam space instead of world space.
    ctx.beginPath(); ctx.arc(x + 2, y + 3, 12.5, 0, 7); ctx.fillStyle = 'rgba(15,45,90,0.3)'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 12.5, 0, 7); ctx.fillStyle = '#dbe4ee'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 9.8, 0, 7); ctx.strokeStyle = TEAMS[s.team].main; ctx.lineWidth = 4.4; ctx.stroke();
    ctx.save(); ctx.translate(x, y); ctx.rotate(s.angle);
    ctx.fillStyle = TEAMS[s.team].deep;
    ctx.beginPath(); ctx.roundRect(-7, -2.4, 14, 4.8, 2.4); ctx.fill(); ctx.restore();
    void fake;
  }
  ctx.restore();
  ctx.beginPath(); ctx.roundRect(958, 524, 258, 196, 12);
  ctx.strokeStyle = 'rgba(148,197,255,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  const call = game.aiPlan && game.phase !== 'aim'
    ? `Azure skip: “${game.aiPlan.text}”`
    : game.tip;
  wrapText(ctx, call, 964, 744, 250, 15, '#e0f2fe');
}

function wrapText(ctx, str, x, y, maxW, size, color) {
  ctx.font = `600 ${size}px ${FONT}`;
  const words = String(str).split(' ');
  let line = '', yy = y;
  for (const w of words) {
    if (ctx.measureText(line + w).width > maxW && line) {
      text(ctx, line.trim(), x, yy, size, color, 'left', 600);
      line = ''; yy += size + 5;
    }
    line += w + ' ';
  }
  if (line.trim()) text(ctx, line.trim(), x, yy, size, color, 'left', 600);
}

function drawSheet(ctx, game, now) {
  const ice = iceTexture();
  // Boards.
  ctx.beginPath(); ctx.roundRect(34, 162, 1212, 316, 18);
  ctx.fillStyle = '#0b2a4a'; ctx.fill();
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3; ctx.stroke();
  ctx.save();
  ctx.beginPath(); ctx.roundRect(42, 170, 1196, 300, 14); ctx.clip();
  ctx.drawImage(ice.canvas, 0, ice.top);
  // Brush trail: polished streaks the sweepers leave on the ice.
  for (const t of game.trail) {
    const p = worldToScreen(t.x, t.y);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(t.angle);
    ctx.fillStyle = `rgba(255,255,255,${0.55 * t.life})`;
    ctx.beginPath(); ctx.ellipse(0, 0, 34, 11, 0, 0, 7); ctx.fill();
    ctx.fillStyle = `rgba(56,189,248,${0.42 * t.life})`;
    ctx.beginPath(); ctx.ellipse(0, 0, 24, 6.5, 0, 0, 7); ctx.fill();
    ctx.restore();
  }
  // Aim prediction: dotted line of travel with the curl baked in.
  if (game.phase === 'aim' && game.aim.prediction) {
    const pts = game.aim.prediction.path;
    ctx.fillStyle = 'rgba(217,119,6,0.9)';
    pts.forEach((pt, i) => {
      if (i % 3) return;
      const p = worldToScreen(pt.x, pt.y);
      ctx.beginPath(); ctx.arc(p.x, p.y, i % 9 === 0 ? 4 : 2.6, 0, 7); ctx.fill();
    });
    const rest = game.aim.prediction.shot;
    if (!rest.removed) {
      const p = worldToScreen(rest.x, rest.y);
      ctx.beginPath(); ctx.arc(p.x, p.y, stonePx, 0, 7);
      ctx.strokeStyle = 'rgba(180,83,9,0.95)'; ctx.lineWidth = 3; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
      panel(ctx, p.x - 62, p.y - stonePx - 30, 124, 26, 'rgba(255,251,235,0.92)');
      text(ctx, game.aim.projected, p.x, p.y - stonePx - 16, 14, '#92400e', 'center', 900);
    }
    if (game.aim.prediction.firstHit) {
      const p = worldToScreen(game.aim.prediction.firstHit.x, game.aim.prediction.firstHit.y);
      ctx.strokeStyle = '#e11d48'; ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(p.x - 9, p.y - 9); ctx.lineTo(p.x + 9, p.y + 9);
      ctx.moveTo(p.x + 9, p.y - 9); ctx.lineTo(p.x - 9, p.y + 9);
      ctx.stroke();
    }
  }
  // Stones, back to front.
  const countingIds = new Set((game.countingStones || []).map((s) => s.id));
  for (const s of [...game.stones].filter((s) => !s.removed).sort((a, b) => a.y - b.y)) {
    drawStone(ctx, s, { counting: countingIds.has(s.id) });
  }
  // People: deliverer at the hack, sweepers with the running stone.
  if (game.phase === 'aim') {
    drawStone(ctx, { team: 'amber', x: SHEET.hackX, y: 0, angle: game.aim.spin * 0.8, flash: 0 });
    drawCurler(ctx, SHEET.hackX - 0.55, 0.34, 'amber', 'deliver', now);
    drawSweeper(ctx, { x: SHEET.hackX + 1.15, y: 0 }, -1, 'amber', now, false);
    drawSweeper(ctx, { x: SHEET.hackX + 1.15, y: 0 }, 1, 'amber', now, false);
  }
  if (game.phase === 'sliding' && game.delivered && !game.delivered.removed) {
    const s = game.delivered;
    if (s.x < SHEET.hackX + 2.4) drawCurler(ctx, s.x - 0.55, s.y + 0.34, s.team, 'deliver', now);
    drawSweeper(ctx, s, -1, s.team, now, game.sweep.active);
    drawSweeper(ctx, s, 1, s.team, now, game.sweep.active);
  }
  if (game.phase === 'ai-thinking') {
    drawStone(ctx, { team: 'azure', x: SHEET.hackX, y: 0, angle: 0.4, flash: 0 });
    drawCurler(ctx, SHEET.hackX - 0.55, 0.34, 'azure', 'deliver', now);
  }
  // Ice spray particles.
  for (const p of game.particles) {
    const s = worldToScreen(p.x, p.y);
    ctx.fillStyle = `rgba(255,255,255,${p.life})`;
    ctx.beginPath(); ctx.arc(s.x, s.y, p.size, 0, 7); ctx.fill();
  }
  ctx.restore();
  if (game.banner) {
    const w = Math.max(340, game.banner.length * 17);
    panel(ctx, 640 - w / 2, 186, w, 52, 'rgba(4,20,44,0.90)');
    text(ctx, game.banner, 640, 213, 25, '#fde68a', 'center', 900);
  }
}

function drawOverlay(ctx, game) {
  if (game.phase === 'menu') {
    ctx.fillStyle = 'rgba(3,8,22,0.72)'; ctx.fillRect(0, 0, VIEW.w, VIEW.h);
    panel(ctx, 340, 120, 600, 540, 'rgba(6,17,38,0.96)');
    text(ctx, 'AURORA SHEET', 640, 196, 58, '#f0f9ff', 'center', 900);
    text(ctx, 'C U R L I N G', 640, 240, 24, '#7dd3fc', 'center', 800);
    wrapText(ctx, 'You skip Amber against the Azure AI. Draw, guard, freeze and take out — hammer last, guards protected early, every end counts.',
      430, 292, 420, 18, '#cbd5e1');
    text(ctx, 'AI SKIP', 640, 424, 14, '#94a3b8', 'center', 800);
    button(ctx, BUTTONS.diffClub, 'CLUB', { active: game.difficulty === 'club' });
    button(ctx, BUTTONS.diffPro, 'PRO', { active: game.difficulty === 'pro' });
    button(ctx, BUTTONS.diffWorld, 'WORLD', { active: game.difficulty === 'world' });
    text(ctx, 'ENDS', 640, 492 - 14, 0.1, 'rgba(0,0,0,0)', 'center');
    button(ctx, BUTTONS.ends4, '4 ends', { active: game.endsChoice === 4 });
    button(ctx, BUTTONS.ends6, '6 ends', { active: game.endsChoice === 6 });
    button(ctx, BUTTONS.ends8, '8 ends', { active: game.endsChoice === 8 });
    button(ctx, BUTTONS.play, 'PLAY THE MATCH', { primary: true });
    text(ctx, 'Mouse aims · wheel sets weight · Q/E curl · SPACE deliver & sweep', 640, 640, 15, '#94a3b8', 'center', 600);
  }
  if (game.helpOpen) {
    ctx.fillStyle = 'rgba(3,8,22,0.78)'; ctx.fillRect(0, 0, VIEW.w, VIEW.h);
    panel(ctx, 290, 110, 700, 580, 'rgba(6,17,38,0.97)');
    text(ctx, 'HOW TO PLAY', 640, 158, 34, '#f0f9ff', 'center', 900);
    const lines = [
      ['AIM', 'Move the mouse — the dotted line shows the curl. ←/→ fine-tunes.'],
      ['WEIGHT', 'Mouse wheel or W/S. Guard, Draw, Raise, Take-out, Peel.'],
      ['CURL', 'Q/E or the buttons. Rotation bends the stone late.'],
      ['DELIVER', 'Click DELIVER or press SPACE.'],
      ['SWEEP', 'Hold SPACE (or mouse) while it runs: farther, straighter.'],
      ['SCORING', 'Closest to the button scores; count every stone nearer'],
      ['', 'than the opponent’s best. Hammer goes to the team scored on.'],
      ['FREE GUARDS', 'First four stones: opponent guards cannot be removed.'],
      ['HOG LINE', 'A stone stopping short of the hog line is taken off.'],
      ['KEYS', 'F fast-forward · M mute · P pause · R new match · H help'],
    ];
    lines.forEach(([k, v], i) => {
      text(ctx, k, 350, 212 + i * 42, 16, '#facc15', 'left', 900);
      text(ctx, v, 500, 212 + i * 42, 16.5, '#e2e8f0', 'left', 600);
    });
    text(ctx, 'Click anywhere to close', 640, 656, 15, '#94a3b8', 'center', 600);
  }
  if (game.phase === 'match-over') {
    ctx.fillStyle = 'rgba(3,8,22,0.62)'; ctx.fillRect(0, 0, VIEW.w, VIEW.h);
    panel(ctx, 370, 210, 540, 440, 'rgba(6,17,38,0.96)');
    const won = game.winner === 'amber';
    text(ctx, won ? 'AMBER WINS THE MATCH' : 'AZURE WINS THE MATCH', 640, 300, 38, won ? '#fde68a' : '#bae6fd', 'center', 900);
    text(ctx, `${game.match.score.amber} — ${game.match.score.azure}`, 640, 372, 64, '#f8fafc', 'center', 900);
    text(ctx, won ? 'The aurora favours the bold skip.' : 'The Azure skip read the ice better. Run it back.', 640, 440, 18, '#cbd5e1', 'center', 600);
    game.match.ends.forEach((row, i) => {
      text(ctx, `End ${i + 1}:  ${row.amber} – ${row.azure}`, 640, 486 + i * 0, 0.1, 'rgba(0,0,0,0)', 'center');
    });
    button(ctx, BUTTONS.again, 'PLAY AGAIN', { primary: true });
  }
}

export function drawGame(ctx, game, now) {
  drawArena(ctx, now);
  drawHud(ctx, game);
  drawSheet(ctx, game, now);
  drawScorecard(ctx, game);
  drawShotPanel(ctx, game);
  drawHouseCam(ctx, game);
  drawOverlay(ctx, game);
  if (game.paused && game.phase !== 'menu') {
    ctx.fillStyle = 'rgba(3,8,22,0.55)'; ctx.fillRect(0, 0, VIEW.w, VIEW.h);
    text(ctx, 'PAUSED — P to resume', 640, 400, 36, '#f0f9ff', 'center', 900);
  }
}
