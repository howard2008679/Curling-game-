// Aurora Sheet Championship — broadcast rendering.
//
// A true 2.5D television look, drawn entirely from code (no image files,
// no network): the sheet is a perspective trapezoid receding toward a
// floodlit horizon, house rings are projected ellipses, stones and
// curlers scale with depth, and four cameras (cover / broadcast /
// follow / house) reframe the action like a live curling broadcast.
//
// Screens: poster menu with four mode cards, tournament ladder, puzzle
// grid, minimal in-play HUD (score bug + commentary subtitle + compact
// shot panel), slow-motion replay letterbox and victory celebration.
//
// Every field of the game object is treated as optional: the renderer
// supplies sensible defaults and never crashes on partial state.
import { SHEET, TEAMS, WEIGHTS, MIN_SPEED, MAX_SPEED, STONES_PER_END } from './config.js';
import { lyingShot } from './rules.js';

export const VIEW = { w: 1280, h: 800, sheetX: 46, sheetY: 318, scaleX: 54, scaleY: 60 };

// Clickable rects. main.js hit-tests these; every rect is drawn exactly
// where it lives here. replayBtn and puzzleNext share a slot because
// they never appear on the same screen.
export const BUTTONS = {
  mute: { x: 1164, y: 14, w: 48, h: 48 },
  help: { x: 1220, y: 14, w: 48, h: 48 },
  back: { x: 28, y: 20, w: 132, h: 52 },
  play: { x: 60, y: 592, w: 388, h: 76 },
  menuTournament: { x: 60, y: 420, w: 272, h: 148 },
  menuPuzzles: { x: 356, y: 420, w: 272, h: 148 },
  menuHotseat: { x: 652, y: 420, w: 272, h: 148 },
  menuDaily: { x: 948, y: 420, w: 272, h: 148 },
  diffClub: { x: 476, y: 592, w: 128, h: 76 },
  diffPro: { x: 612, y: 592, w: 128, h: 76 },
  diffWorld: { x: 748, y: 592, w: 128, h: 76 },
  ends4: { x: 904, y: 592, w: 100, h: 76 },
  ends6: { x: 1012, y: 592, w: 100, h: 76 },
  ends8: { x: 1120, y: 592, w: 100, h: 76 },
  throwBtn: { x: 900, y: 694, w: 352, h: 58 },
  curlUp: { x: 900, y: 640, w: 112, h: 44 },
  curlStraight: { x: 1020, y: 640, w: 112, h: 44 },
  curlDown: { x: 1140, y: 640, w: 112, h: 44 },
  again: { x: 520, y: 700, w: 240, h: 64 },
  puzzleNext: { x: 1004, y: 700, w: 240, h: 64 },
  replayBtn: { x: 1004, y: 700, w: 240, h: 64 },
};

const FONT = '"Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

// Deterministic pseudo-random source so speckle, stars and crowd are
// identical every frame (and in frozen screenshots).
function seededRng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// ---------------------------------------------------------------------
// Perspective camera
//
// World: x runs hack -> house, y across the sheet (0 = centre line,
// positive y is the near side). The projection is an oblique broadcast
// camera: the near edge of the sheet is longer and lower, the far edge
// shorter and higher, and the house end rises toward the horizon.
// `scale` (px per metre along x) grows with y, so near stones and
// curlers are drawn bigger than far ones.
// ---------------------------------------------------------------------
const CAMERA_PRESETS = {
  cover:     { focusX: 12.4, zoomPx: 66,  cy: 452, yRatio: 0.82, rise: 6.4, skew: -12, depth: 0.052 },
  broadcast: { focusX: 10.6, zoomPx: 52,  cy: 435, yRatio: 0.88, rise: 4.2, skew: -9,  depth: 0.055 },
  follow:    { focusX: 10.6, zoomPx: 94,  cy: 438, yRatio: 0.86, rise: 5.0, skew: -10, depth: 0.050 },
  house:     { focusX: SHEET.teeX, zoomPx: 116, cy: 420, yRatio: 0.86, rise: 4.0, skew: -9, depth: 0.046 },
};
const BROADCAST_PX = CAMERA_PRESETS.broadcast.zoomPx;

let currentCam = { ...CAMERA_PRESETS.broadcast, mode: 'broadcast', shakeX: 0, shakeY: 0 };

// Resolve the effective camera from game.camera, falling back to a
// phase-appropriate default when main.js has not supplied one.
// camera.zoom may be a multiplier of the broadcast framing (1 = whole
// sheet) or an absolute px-per-metre value; both are honoured.
function resolveCamera(game, now) {
  const given = game.camera || {};
  let mode = given.mode;
  if (!CAMERA_PRESETS[mode]) {
    if (game.phase === 'menu') mode = 'cover';
    else if (game.phase === 'sliding' || game.phase === 'replay') mode = 'follow';
    else if (game.phase === 'end-over' || game.phase === 'match-over') mode = 'house';
    else mode = 'broadcast';
  }
  const cam = { ...CAMERA_PRESETS[mode], mode, shakeX: 0, shakeY: 0 };
  if (Number.isFinite(given.focusX)) cam.focusX = clamp(given.focusX, -1.5, 22.5);
  else if (mode === 'follow' && game.delivered) cam.focusX = clamp(game.delivered.x + 1.6, 2, 19.4);
  if (Number.isFinite(given.zoom) && given.zoom > 0) {
    cam.zoomPx = given.zoom > 10
      ? clamp(given.zoom, 34, 175)
      : clamp(BROADCAST_PX * given.zoom, 34, 175);
  }
  const shake = Number(given.shake) || 0;
  if (shake > 0 && !game.frozen) {
    const amp = shake > 3 ? Math.min(shake, 12) : shake * 9;
    cam.shakeX = Math.sin(now / 29) * amp;
    cam.shakeY = Math.cos(now / 23) * amp * 0.7;
  }
  currentCam = cam;
  return cam;
}

// Project a world point to screen space. Returns the screen position
// plus the local px-per-metre scale used to size stones and people.
function project(cam, x, y) {
  const scale = cam.zoomPx * (1 + cam.depth * y);
  return {
    x: VIEW.w / 2 + (x - cam.focusX) * scale + cam.skew * y + cam.shakeX,
    y: cam.cy + y * cam.zoomPx * cam.yRatio
      - (x - cam.focusX) * cam.rise * (cam.zoomPx / BROADCAST_PX) + cam.shakeY,
    scale,
    yScale: cam.zoomPx * cam.yRatio,
  };
}

// Public mapping helpers (mouse aim uses screenToWorld). They use the
// most recently drawn camera, which during the aim phase is the
// broadcast framing, so aiming matches what is on screen.
export function worldToScreen(x, y) {
  const p = project(currentCam, x, y);
  return { x: p.x, y: p.y, scale: p.scale };
}
export function screenToWorld(px, py) {
  const cam = currentCam.mode === 'cover' ? CAMERA_PRESETS.broadcast : currentCam;
  let y = (py - cam.cy) / (cam.zoomPx * cam.yRatio);
  let u = 0;
  for (let i = 0; i < 4; i++) {
    u = (px - VIEW.w / 2 - cam.skew * y) / (cam.zoomPx * (1 + cam.depth * y));
    y = (py - cam.cy + u * cam.rise * (cam.zoomPx / BROADCAST_PX)) / (cam.zoomPx * cam.yRatio);
  }
  return { x: cam.focusX + u, y };
}

// ---------------------------------------------------------------------
// Small drawing helpers
// ---------------------------------------------------------------------
function text(ctx, str, x, y, size, color = '#e2e8f0', align = 'left', weight = 700, spacing = 0) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  try { ctx.letterSpacing = spacing ? `${spacing}px` : '0px'; } catch { /* older canvas */ }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(String(str), x, y);
  try { ctx.letterSpacing = '0px'; } catch { /* ignore */ }
}

// Draw text, shrinking the font until it fits maxW.
function fitText(ctx, str, x, y, size, maxW, color, align = 'left', weight = 700, spacing = 0) {
  let s = size;
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > 9 && ctx.measureText(String(str)).width + spacing * String(str).length > maxW) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
  text(ctx, str, x, y, s, color, align, weight, spacing);
  return s;
}

function wrapText(ctx, str, x, y, maxW, size, color, lineH = size + 6, weight = 600, maxLines = 3) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const words = String(str || '').split(/\s+/).filter(Boolean);
  let line = '', yy = y, lines = 0;
  for (const w of words) {
    if (ctx.measureText(line + w).width > maxW && line) {
      text(ctx, line.trim(), x, yy, size, color, 'left', weight);
      line = ''; yy += lineH;
      if (++lines >= maxLines) return yy;
    }
    line += w + ' ';
  }
  if (line.trim() && lines < maxLines) text(ctx, line.trim(), x, yy, size, color, 'left', weight);
  return yy + lineH;
}

// Like fitText, but never shrinks below minSize: overlong strings are
// ellipsised instead, so text can never spill past its allotted width
// (and over a neighbouring button) no matter how long the copy is.
function fitEllipsis(ctx, str, x, y, size, maxW, color, align = 'left', weight = 700, minSize = 15) {
  let s = size;
  let out = String(str);
  ctx.font = `${weight} ${s}px ${FONT}`;
  while (s > minSize && ctx.measureText(out).width > maxW) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${FONT}`;
  }
  if (ctx.measureText(out).width > maxW) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
    out = `${out.trimEnd()}…`;
  }
  text(ctx, out, x, y, s, color, align, weight);
  return s;
}

// Split a string into wrapped lines (for vertically centring a block).
function wrapLines(ctx, str, maxW, size, weight = 600, maxLines = 2) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const words = String(str || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && ctx.measureText(`${line} ${w}`).width > maxW) {
      lines.push(line);
      line = w;
      if (lines.length >= maxLines) break;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines.length ? lines : [''];
}

function panel(ctx, x, y, w, h, fill = 'rgba(7,16,34,0.90)', radius = 16, stroke = 'rgba(148,197,255,0.22)') {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
}

function quad(ctx, pts, fill, stroke) {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
}

const hovered = (game, r) => game.mouse
  && game.mouse.x >= r.x && game.mouse.x <= r.x + r.w
  && game.mouse.y >= r.y && game.mouse.y <= r.y + r.h;

function button(ctx, game, r, label, opts = {}) {
  const { active = false, primary = false, disabled = false, size } = opts;
  const hot = !disabled && hovered(game, r);
  ctx.save();
  if (primary && !disabled) { ctx.shadowColor = 'rgba(245,158,11,0.55)'; ctx.shadowBlur = hot ? 26 : 16; }
  else if (hot) { ctx.shadowColor = 'rgba(56,189,248,0.45)'; ctx.shadowBlur = 18; }
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, 14);
  const grad = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
  if (primary && !disabled) { grad.addColorStop(0, '#fcd34d'); grad.addColorStop(0.55, '#f59e0b'); grad.addColorStop(1, '#d97706'); }
  else if (active) { grad.addColorStop(0, '#0e7490'); grad.addColorStop(1, '#155e75'); }
  else if (disabled) { grad.addColorStop(0, 'rgba(30,41,59,0.85)'); grad.addColorStop(1, 'rgba(15,23,42,0.85)'); }
  else { grad.addColorStop(0, hot ? 'rgba(43,72,120,0.97)' : 'rgba(30,48,80,0.95)'); grad.addColorStop(1, 'rgba(13,26,50,0.95)'); }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, 14);
  ctx.strokeStyle = active ? '#67e8f9' : primary && !disabled ? '#fde68a' : 'rgba(148,197,255,0.38)';
  ctx.lineWidth = active || primary ? 2.5 : 1.5;
  ctx.stroke();
  // Glossy top edge, like a broadcast graphic.
  ctx.beginPath();
  ctx.roundRect(r.x + 3, r.y + 3, r.w - 6, r.h * 0.42, 11);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  fitText(ctx, label, r.x + r.w / 2, r.y + r.h / 2 + 1, size || (primary ? 25 : 18), r.w - 18,
    primary && !disabled ? '#451a03' : disabled ? '#64748b' : '#e0f2fe', 'center', 900, 0.5);
}

// ---------------------------------------------------------------------
// Pre-rendered arena layers (sky + mountains, stands + crowd).
// Static geometry is painted once to offscreen canvases so the frame
// loop only pays for aurora, ice and actors — comfortably 60fps.
// ---------------------------------------------------------------------
let skyLayer = null;
let standsLayer = null;

function makeCanvas() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = VIEW.w; c.height = VIEW.h;
  return c;
}

function buildSkyLayer() {
  const c = makeCanvas();
  if (!c) return null;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, VIEW.h);
  sky.addColorStop(0, '#020617');
  sky.addColorStop(0.34, '#071633');
  sky.addColorStop(0.62, '#0a2247');
  sky.addColorStop(1, '#030712');
  g.fillStyle = sky;
  g.fillRect(0, 0, VIEW.w, VIEW.h);
  // Stars.
  const rnd = seededRng(1234);
  for (let i = 0; i < 420; i++) {
    const x = rnd() * VIEW.w, y = rnd() * 300;
    g.globalAlpha = 0.25 + rnd() * 0.75 * (1 - y / 340);
    g.fillStyle = rnd() < 0.12 ? '#bae6fd' : '#f8fafc';
    g.beginPath(); g.arc(x, y, rnd() < 0.06 ? 1.9 : 1.05, 0, TAU); g.fill();
  }
  g.globalAlpha = 1;
  // Moon with halo, tucked into the top-right corner clear of the
  // cover title's final T, the mute button and the floodlight panel.
  const moon = g.createRadialGradient(1144, 56, 4, 1144, 56, 66);
  moon.addColorStop(0, 'rgba(226,246,255,0.55)');
  moon.addColorStop(0.35, 'rgba(148,197,255,0.16)');
  moon.addColorStop(1, 'rgba(148,197,255,0)');
  g.fillStyle = moon;
  g.fillRect(1064, 0, 170, 140);
  g.beginPath(); g.arc(1144, 56, 18, 0, TAU); g.fillStyle = '#eef7ff'; g.fill();
  g.beginPath(); g.arc(1136, 50, 15, 0, TAU); g.fillStyle = 'rgba(180,205,230,0.35)'; g.fill();
  // Distant mountain ranges, two depths of silhouette.
  const range = (baseY, amp, color, seed) => {
    const r = seededRng(seed);
    g.beginPath();
    g.moveTo(0, baseY);
    let x = 0;
    while (x < VIEW.w) {
      const peakX = x + 46 + r() * 90;
      const peakY = baseY - amp * (0.45 + r() * 0.75);
      g.lineTo(peakX, peakY);
      // Snow cap on the taller peaks.
      if (peakY < baseY - amp * 0.72) {
        g.lineTo(peakX + 13, peakY + 15);
        g.lineTo(peakX + 4, peakY + 10);
        g.lineTo(peakX - 5, peakY + 16);
        g.lineTo(peakX - 13, peakY + 13);
        g.lineTo(peakX, peakY);
      }
      x = peakX + 40 + r() * 80;
      g.lineTo(Math.min(x, VIEW.w), baseY - amp * r() * 0.3);
    }
    g.lineTo(VIEW.w, baseY + 90);
    g.lineTo(0, baseY + 90);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  };
  range(268, 118, '#0d2447', 77);
  range(306, 84, '#081831', 99);
  // Frozen lake / apron floor below the horizon.
  const floor = g.createLinearGradient(0, 300, 0, VIEW.h);
  floor.addColorStop(0, '#0b2142');
  floor.addColorStop(0.5, '#071831');
  floor.addColorStop(1, '#02060f');
  g.fillStyle = floor;
  g.fillRect(0, 306, VIEW.w, VIEW.h - 306);
  return c;
}

function buildStandsLayer() {
  const c = makeCanvas();
  if (!c) return null;
  const g = c.getContext('2d');
  const rnd = seededRng(4242);
  // Main grandstand bank behind the far boards: a raked trapezoid of
  // thousands of spectators, painted once.
  const bank = [{ x: 30, y: 322 }, { x: 1250, y: 252 }, { x: 1250, y: 168 }, { x: 30, y: 216 }];
  quad(g, bank, '#0a1c38', 'rgba(125,211,252,0.18)');
  g.save();
  g.beginPath();
  bank.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
  g.closePath();
  g.clip();
  // Tier shading.
  for (let i = 0; i < 7; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.16)';
    g.fillRect(0, 160 + i * 24, VIEW.w, 12);
  }
  const palette = ['#f59e0b', '#38bdf8', '#e2e8f0', '#fda4af', '#a7f3d0', '#c4b5fd', '#fde68a', '#93c5fd'];
  for (let i = 0; i < 3400; i++) {
    const x = 24 + rnd() * 1232;
    const topY = lerp(214, 166, x / VIEW.w);
    const botY = lerp(320, 250, x / VIEW.w);
    const y = topY + rnd() * (botY - topY);
    const s = 1.6 + rnd() * 2.2;
    g.globalAlpha = 0.5 + rnd() * 0.5;
    g.fillStyle = palette[(rnd() * palette.length) | 0];
    g.beginPath(); g.arc(x, y, s, 0, TAU); g.fill();               // head
    g.fillRect(x - s, y + s * 0.8, s * 2, s * 1.5);                // shoulders
  }
  g.globalAlpha = 1;
  g.restore();
  // Roof line and banner strip over the stand.
  quad(g, [{ x: 18, y: 222 }, { x: 1262, y: 150 }, { x: 1262, y: 136 }, { x: 18, y: 206 }],
    'rgba(6,20,42,0.96)', 'rgba(125,211,252,0.35)');
  // Floodlight towers at both ends of the arena.
  for (const tx of [86, 1194]) {
    g.strokeStyle = '#1e3a5f';
    g.lineWidth = 7;
    g.beginPath(); g.moveTo(tx, 330); g.lineTo(tx, 128); g.stroke();
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(tx - 16, 330); g.lineTo(tx, 210); g.lineTo(tx + 16, 330);
    g.stroke();
    panel(g, tx - 34, 84, 68, 46, '#0b2242', 8, 'rgba(125,211,252,0.5)');
    for (let r = 0; r < 2; r++) for (let col = 0; col < 3; col++) {
      const lx = tx - 20 + col * 20, ly = 97 + r * 20;
      const glow = g.createRadialGradient(lx, ly, 1, lx, ly, 17);
      glow.addColorStop(0, 'rgba(255,255,240,0.95)');
      glow.addColorStop(0.4, 'rgba(190,230,255,0.45)');
      glow.addColorStop(1, 'rgba(190,230,255,0)');
      g.fillStyle = glow;
      g.beginPath(); g.arc(lx, ly, 17, 0, TAU); g.fill();
      g.beginPath(); g.arc(lx, ly, 5.5, 0, TAU); g.fillStyle = '#fffff2'; g.fill();
    }
  }
  // Foreground crowd silhouettes along the bottom edge (near stand,
  // out of focus) — heads and raised arms in near-black.
  const fr = seededRng(808);
  g.fillStyle = 'rgba(2,6,16,0.92)';
  for (let x = -10; x < VIEW.w + 20; x += 26 + fr() * 22) {
    const r = 15 + fr() * 13;
    const y = VIEW.h + 6 - fr() * 16;
    g.beginPath(); g.arc(x, y, r, Math.PI, TAU); g.fill();
    if (fr() < 0.16) { // raised arm
      g.save();
      g.translate(x + r * 0.7, y - r * 0.4);
      g.rotate(-0.5 - fr() * 0.5);
      g.fillRect(-3, -44 - fr() * 22, 7, 50);
      g.restore();
    }
  }
  return c;
}

// Animated aurora ribbons with shimmering vertical rays.
function drawAuroraSky(ctx, now) {
  const t = now / 1000;
  const bands = [
    { y: 52, amp: 26, width: 46, color: '52,255,190', alpha: 0.20, speed: 0.11, phase: 0 },
    { y: 92, amp: 32, width: 34, color: '56,189,248', alpha: 0.16, speed: 0.08, phase: 2.1 },
    { y: 128, amp: 24, width: 24, color: '167,139,250', alpha: 0.13, speed: 0.14, phase: 4.4 },
  ];
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const b of bands) {
    const pts = [];
    for (let x = -40; x <= VIEW.w + 40; x += 32) {
      const y = b.y + Math.sin(x / 260 + t * b.speed * TAU * 0.16 + b.phase) * b.amp
        + Math.sin(x / 97 - t * 0.22 + b.phase) * 7;
      pts.push({ x, y });
    }
    // Soft body of the ribbon.
    for (const [wMul, aMul] of [[1.9, 0.35], [1, 0.8], [0.45, 1]]) {
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = `rgba(${b.color},${b.alpha * aMul})`;
      ctx.lineWidth = b.width * wMul;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    // Curtain rays hanging from the ribbon.
    ctx.lineWidth = 2.2;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const shimmer = 0.5 + 0.5 * Math.sin(t * 1.7 + i * 1.35 + b.phase);
      const len = 34 + shimmer * 58;
      const grad = ctx.createLinearGradient(p.x, p.y, p.x + 10, p.y + len);
      grad.addColorStop(0, `rgba(${b.color},${0.16 * shimmer + 0.04})`);
      grad.addColorStop(1, `rgba(${b.color},0)`);
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y + 4);
      ctx.lineTo(p.x + 10, p.y + len);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Floodlight cones washing over the ice (drawn over the sheet).
function drawFloodlightCones(ctx, now) {
  const flicker = 0.92 + Math.sin(now / 700) * 0.05;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [tx, tx2] of [[86, 330], [1194, 950]]) {
    const grad = ctx.createLinearGradient(tx, 110, tx2, 560);
    grad.addColorStop(0, `rgba(190,230,255,${0.13 * flicker})`);
    grad.addColorStop(1, 'rgba(190,230,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(tx - 26, 112);
    ctx.lineTo(tx + 26, 112);
    ctx.lineTo(tx2 + 300, 600);
    ctx.lineTo(tx2 - 300, 600);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------
// The perspective sheet: trapezoid ice, projected house rings, lines,
// pebble texture, ad boards and side boards.
// ---------------------------------------------------------------------
const ADS = [
  ['AURORA ICE', '#0c2d52', '#7dd3fc'],
  ['NORTHLIGHT', '#241a4d', '#c4b5fd'],
  ['FROST & CO', '#083344', '#67e8f9'],
  ['PEBBLE & SONS', '#3b1d0a', '#fcd34d'],
  ['GLACIER AIR', '#0c2d52', '#bae6fd'],
  ['HURRY HARD!', '#4a0e1c', '#fda4af'],
];

// Precomputed pebble / scratch field in world space (projected per
// frame; a few hundred 1-2px rects is far cheaper than a texture warp).
const PEBBLES = (() => {
  const rnd = seededRng(20261230);
  const pts = [];
  for (let i = 0; i < 1500; i++) {
    pts.push({ x: -0.5 + rnd() * 22.2, y: (rnd() * 2 - 1) * SHEET.halfWidth, r: 0.5 + rnd() * 1.4, light: rnd() < 0.55 });
  }
  return pts;
})();
const SCRATCHES = (() => {
  const rnd = seededRng(555);
  const lines = [];
  for (let i = 0; i < 80; i++) {
    lines.push({
      x: rnd() * 21, y: (rnd() * 2 - 1) * 2.1,
      len: 0.7 + rnd() * 2.4, drift: (rnd() - 0.5) * 0.22,
    });
  }
  return lines;
})();

// A world-space circle (house ring, target) as a projected polygon —
// this is what turns the rings into perspective ellipses.
function projectedCircle(ctx, cam, cx, cy, r, fill, stroke, lineWidth = 2) {
  ctx.beginPath();
  const steps = 44;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * TAU;
    const p = project(cam, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function sheetQuad(cam, x0, x1, y0, y1) {
  return [
    project(cam, x0, y0), project(cam, x1, y0),
    project(cam, x1, y1), project(cam, x0, y1),
  ];
}

function drawAdBoards(ctx, cam) {
  // Boards standing behind the far edge, segmented along the sheet so
  // they shrink and tilt with perspective.
  const segW = 22.4 / ADS.length;
  ADS.forEach(([label, bg, fg], i) => {
    const x0 = -0.7 + i * segW, x1 = x0 + segW - 0.09;
    const base0 = project(cam, x0, -SHEET.halfWidth - 0.34);
    const base1 = project(cam, x1, -SHEET.halfWidth - 0.34);
    // Cull segments wholly out of frame (zoomed follow/house cameras);
    // partially visible boards crop at the frame edge like a real
    // broadcast camera.
    if (Math.max(base0.x, base1.x) < 0 || Math.min(base0.x, base1.x) > VIEW.w) return;
    const h0 = 0.62 * base0.scale, h1 = 0.62 * base1.scale;
    quad(ctx, [
      { x: base0.x, y: base0.y - h0 }, { x: base1.x, y: base1.y - h1 },
      { x: base1.x, y: base1.y }, { x: base0.x, y: base0.y },
    ], bg, 'rgba(148,197,255,0.35)');
    const mx = (base0.x + base1.x) / 2, my = (base0.y + base1.y) / 2 - (h0 + h1) / 4;
    if (mx < 0 || mx > VIEW.w) return; // board crops in, label wholly off-frame
    const ang = Math.atan2(base1.y - base0.y, base1.x - base0.x);
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(ang);
    fitText(ctx, label, 0, 0, Math.max(11, h0 * 0.52), Math.abs(base1.x - base0.x) - 14, fg, 'center', 900, 1);
    ctx.restore();
  });
}

function drawPerspectiveSheet(ctx, cam, game, now) {
  const hw = SHEET.halfWidth;
  // Dark apron around the sheet, then the boards.
  quad(ctx, sheetQuad(cam, -1.5, 22.9, -hw - 0.85, hw + 0.85), '#0a1e3c');
  drawAdBoards(ctx, cam);
  // Ice body with a vertical light gradient (bright far, deep near).
  const corners = sheetQuad(cam, -0.6, 21.9, -hw, hw);
  const topY = Math.min(...corners.map((p) => p.y));
  const botY = Math.max(...corners.map((p) => p.y));
  const ice = ctx.createLinearGradient(0, topY, 0, botY);
  ice.addColorStop(0, '#cfe8fa');
  ice.addColorStop(0.38, '#eef8ff');
  ice.addColorStop(0.72, '#dceffb');
  ice.addColorStop(1, '#b9dcf5');
  quad(ctx, corners, ice);
  ctx.save();
  ctx.beginPath();
  corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.clip();
  // Free-guard zone tint between hog line and tee.
  quad(ctx, sheetQuad(cam, SHEET.hogX, SHEET.teeX, -hw, hw), 'rgba(245,158,11,0.13)');
  // Pebble texture catching the floodlights.
  for (const pt of PEBBLES) {
    const p = project(cam, pt.x, pt.y);
    if (p.x < -6 || p.x > VIEW.w + 6 || p.y < topY - 4 || p.y > botY + 4) continue;
    const s = pt.r * (p.scale / BROADCAST_PX);
    ctx.fillStyle = pt.light ? 'rgba(255,255,255,0.55)' : 'rgba(125,180,230,0.30)';
    ctx.fillRect(p.x, p.y, s, s * 0.7);
  }
  // Skate scratches and old brush polish.
  ctx.strokeStyle = 'rgba(110,165,220,0.20)';
  ctx.lineWidth = 1;
  for (const sc of SCRATCHES) {
    const a = project(cam, sc.x, sc.y);
    const b = project(cam, sc.x + sc.len, sc.y + sc.drift);
    if (a.x < -40 || a.x > VIEW.w + 40) continue;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  // House rings as perspective ellipses.
  const rings = [['#1d4ed8', 1.83], ['#f8fafc', 1.22], ['#e11d48', 0.61], ['#f8fafc', 0.15]];
  for (const [color, r] of rings) {
    projectedCircle(ctx, cam, SHEET.teeX, 0, r,
      color === '#f8fafc' ? 'rgba(248,250,252,0.96)' : color + 'e6',
      'rgba(15,40,80,0.35)', 2);
  }
  const tee = project(cam, SHEET.teeX, 0);
  ctx.beginPath();
  ctx.ellipse(tee.x, tee.y, 0.055 * tee.scale, 0.045 * tee.scale, 0, 0, TAU);
  ctx.fillStyle = '#e11d48';
  ctx.fill();
  // Lines: centre, tee, hog, back, near hog — quads in perspective.
  const vLine = (x, wMetres, color) =>
    quad(ctx, sheetQuad(cam, x - wMetres / 2, x + wMetres / 2, -hw, hw), color);
  quad(ctx, sheetQuad(cam, -0.6, 21.9, -0.028, 0.028), 'rgba(30,90,160,0.50)');
  vLine(SHEET.teeX, 0.05, 'rgba(30,90,160,0.65)');
  vLine(SHEET.hogX, 0.13, 'rgba(225,29,72,0.85)');
  vLine(SHEET.backX, 0.09, 'rgba(225,29,72,0.85)');
  vLine(2.6, 0.05, 'rgba(30,90,160,0.45)');
  // Hacks at the delivery end.
  for (const dy of [-0.28, 0.28]) {
    const p = project(cam, SHEET.hackX, dy);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-0.06);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(-0.34 * p.scale, -0.07 * p.scale, 0.68 * p.scale, 0.14 * p.scale, 4);
    ctx.fill();
    ctx.fillStyle = '#475569';
    ctx.fillRect(-0.34 * p.scale, -0.07 * p.scale, 0.68 * p.scale, 3);
    ctx.restore();
  }
  // Painted ice lettering, skewed with the sheet.
  const iceLabel = (str, wx, wy, color) => {
    const p = project(cam, wx, wy);
    if (p.x < 0 || p.x > VIEW.w) return;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.transform(1, -cam.rise / BROADCAST_PX * 0.9, -0.35, 0.62, 0, 0);
    text(ctx, str, 0, 0, Math.max(10, 0.30 * p.scale), color, 'center', 900, 2);
    ctx.restore();
  };
  iceLabel('HOG LINE', SHEET.hogX, -hw + 0.42, 'rgba(190,18,60,0.75)');
  iceLabel('FREE GUARD ZONE', (SHEET.hogX + SHEET.teeX) / 2, hw - 0.40, 'rgba(146,64,14,0.62)');
  iceLabel('BACK LINE', SHEET.backX, -hw + 0.42, 'rgba(190,18,60,0.7)');
  ctx.restore();
  // Near boards: a low wall in the foreground with a light strip.
  const near = sheetQuad(cam, -0.6, 21.9, hw + 0.02, hw + 0.30);
  quad(ctx, near, '#0b2a4a', 'rgba(56,189,248,0.55)');
  const strip = sheetQuad(cam, -0.6, 21.9, hw + 0.02, hw + 0.09);
  quad(ctx, strip, 'rgba(56,189,248,0.75)');
  // Far boards lip.
  quad(ctx, sheetQuad(cam, -0.6, 21.9, -hw - 0.30, -hw - 0.02), '#0b2a4a', 'rgba(56,189,248,0.4)');
}

// Brush-polish trail the sweepers leave on the ice.
function drawBrushTrail(ctx, cam, game) {
  for (const t of game.trail || []) {
    const p = project(cam, t.x, t.y);
    if (p.x < -60 || p.x > VIEW.w + 60) continue;
    const life = clamp(t.life ?? 1, 0, 1);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate((t.angle || 0) * 0.55 - 0.05);
    ctx.fillStyle = `rgba(255,255,255,${0.50 * life})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.62 * p.scale, 0.20 * p.scale, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = `rgba(56,189,248,${0.38 * life})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.44 * p.scale, 0.12 * p.scale, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

// Spotlight pool that tracks the delivered stone.
function drawSpotlightPool(ctx, cam, game, now) {
  const s = game.delivered;
  if (!s || s.removed || (game.phase !== 'sliding' && game.phase !== 'replay')) return;
  const p = project(cam, s.x, s.y);
  const rx = 2.1 * p.scale, ry = 0.95 * p.scale;
  const pool = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, rx);
  pool.addColorStop(0, 'rgba(255,246,200,0.34)');
  pool.addColorStop(0.55, 'rgba(190,230,255,0.16)');
  pool.addColorStop(1, 'rgba(190,230,255,0)');
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(1, ry / rx);
  ctx.translate(-p.x, -p.y);
  ctx.fillStyle = pool;
  ctx.beginPath(); ctx.arc(p.x, p.y, rx, 0, TAU); ctx.fill();
  ctx.restore();
  // Beam from the gantry.
  const beam = ctx.createLinearGradient(p.x, 90, p.x, p.y);
  beam.addColorStop(0, 'rgba(220,242,255,0.10)');
  beam.addColorStop(1, 'rgba(220,242,255,0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(p.x - 26, 84);
  ctx.lineTo(p.x + 26, 84);
  ctx.lineTo(p.x + rx * 0.8, p.y);
  ctx.lineTo(p.x - rx * 0.8, p.y);
  ctx.closePath();
  ctx.fill();
}

// ---------------------------------------------------------------------
// Stones: chunky 3D granite with speckle, team striking band, handle,
// contact shadow and a reflection streak on the ice.
// ---------------------------------------------------------------------
const SPECKLE = (() => {
  const rnd = seededRng(31415);
  const pts = [];
  for (let i = 0; i < 46; i++) {
    const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.9;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * 0.8, s: 0.02 + rnd() * 0.045, dark: rnd() < 0.6 });
  }
  return pts;
})();

// Draw one stone centred at screen (cx, cy) with radius r (px).
// Used for world stones, the menu hero stone and HUD mini-stones.
function drawStone3D(ctx, cx, cy, r, team, angle = 0, opts = {}) {
  const t = TEAMS[team] || TEAMS.amber;
  const ry = r * 0.80;
  // Reflection streak on the ice below the stone.
  if (opts.reflection !== false) {
    const refl = ctx.createLinearGradient(0, cy, 0, cy + r * 1.9);
    refl.addColorStop(0, 'rgba(255,255,255,0.30)');
    refl.addColorStop(0.4, `${t.main}33`);
    refl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = refl;
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.95, r * 0.72, r * 0.95, 0, 0, TAU);
    ctx.fill();
  }
  // Contact shadow.
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.10, cy + ry * 0.72, r * 1.02, ry * 0.52, 0, 0, TAU);
  ctx.fillStyle = 'rgba(10,35,75,0.38)';
  ctx.fill();
  // Granite body: side wall then domed top face.
  const wall = ctx.createLinearGradient(0, cy - ry, 0, cy + ry);
  wall.addColorStop(0, '#aebfd2');
  wall.addColorStop(0.55, '#7d8ea3');
  wall.addColorStop(1, '#54657c');
  ctx.beginPath();
  ctx.ellipse(cx, cy + ry * 0.16, r, ry, 0, 0, TAU);
  ctx.fillStyle = wall;
  ctx.fill();
  const top = ctx.createRadialGradient(cx - r * 0.38, cy - ry * 0.55, r * 0.12, cx, cy - ry * 0.1, r * 1.05);
  top.addColorStop(0, '#ffffff');
  top.addColorStop(0.5, '#e2eaf2');
  top.addColorStop(0.85, '#b6c4d4');
  top.addColorStop(1, '#8fa2b8');
  ctx.beginPath();
  ctx.ellipse(cx, cy - ry * 0.10, r, ry, 0, 0, TAU);
  ctx.fillStyle = top;
  ctx.fill();
  ctx.strokeStyle = 'rgba(51,65,85,0.55)';
  ctx.lineWidth = Math.max(1, r * 0.045);
  ctx.stroke();
  // Granite speckle.
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy - ry * 0.10, r * 0.98, ry * 0.98, 0, 0, TAU);
  ctx.clip();
  for (const sp of SPECKLE) {
    ctx.fillStyle = sp.dark ? 'rgba(71,85,105,0.35)' : 'rgba(255,255,255,0.6)';
    ctx.beginPath();
    ctx.arc(cx + sp.x * r, cy - ry * 0.10 + sp.y * r, Math.max(0.7, sp.s * r), 0, TAU);
    ctx.fill();
  }
  // Team striking band around the shoulder.
  ctx.beginPath();
  ctx.ellipse(cx, cy - ry * 0.10, r * 0.80, ry * 0.80, 0, 0, TAU);
  ctx.strokeStyle = t.main;
  ctx.lineWidth = r * 0.30;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, cy - ry * 0.10, r * 0.80, ry * 0.80, 0, Math.PI * 1.05, Math.PI * 1.75);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = r * 0.10;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, cy - ry * 0.10, r * 0.62, ry * 0.62, 0, 0, TAU);
  ctx.fillStyle = '#eef3f8';
  ctx.fill();
  ctx.restore();
  // Handle: centre post plus grip bar, rotated by the stone's turn
  // (screen y compressed to match the perspective).
  const hx = Math.cos(angle), hy = Math.sin(angle) * 0.62;
  const postY = cy - ry * 0.34;
  ctx.strokeStyle = t.handle;
  ctx.lineCap = 'round';
  ctx.lineWidth = r * 0.30;
  ctx.beginPath();
  ctx.moveTo(cx - hx * r * 0.52, postY - hy * r * 0.52);
  ctx.lineTo(cx + hx * r * 0.52, postY + hy * r * 0.52);
  ctx.stroke();
  ctx.strokeStyle = t.main;
  ctx.lineWidth = r * 0.19;
  ctx.beginPath();
  ctx.moveTo(cx - hx * r * 0.52, postY - hy * r * 0.52 - r * 0.05);
  ctx.lineTo(cx + hx * r * 0.52, postY + hy * r * 0.52 - r * 0.05);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, postY - r * 0.06, r * 0.21, r * 0.17, 0, 0, TAU);
  ctx.fillStyle = t.light;
  ctx.fill();
  ctx.strokeStyle = t.deep;
  ctx.lineWidth = Math.max(1, r * 0.04);
  ctx.stroke();
  // Specular kiss from the floodlights.
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.42, cy - ry * 0.62, r * 0.30, ry * 0.20, -0.5, 0, TAU);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fill();
}

// World stone with speed streaks, impact flash and counting ring.
function drawWorldStone(ctx, cam, s, game, now, opts = {}) {
  const p = project(cam, s.x, s.y);
  if (p.x < -140 || p.x > VIEW.w + 140 || p.y < -80 || p.y > VIEW.h + 120) return;
  const r = SHEET.stoneRadius * p.scale * 1.22;
  const vx = s.vx || 0, vy = s.vy || 0;
  const speed = Math.hypot(vx, vy);
  // Motion-blur ghosts and speed lines on a fast stone.
  if (s.moving && speed > 0.9) {
    for (let i = 3; i >= 1; i--) {
      const gp = project(cam, s.x - vx * 0.055 * i, s.y - vy * 0.055 * i);
      ctx.save();
      ctx.globalAlpha = 0.10 + (3 - i) * 0.05;
      drawStone3D(ctx, gp.x, gp.y, r * (1 - i * 0.05), s.team, s.angle || 0, { reflection: false });
      ctx.restore();
    }
    if (speed > 1.5) {
      const back = project(cam, s.x - vx * 0.42, s.y - vy * 0.42);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineCap = 'round';
      for (const off of [-0.55, -0.2, 0.25, 0.6]) {
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x + off * r * 0.4, p.y + off * r);
        ctx.lineTo(back.x + off * r * 0.4, back.y + off * r);
        ctx.stroke();
      }
    }
  }
  drawStone3D(ctx, p.x, p.y, r, s.team, s.angle || 0);
  // Impact flash ring.
  if (s.flash > 0) {
    const f = clamp(s.flash, 0, 1);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r + (1 - f) * r * 1.5, (r + (1 - f) * r * 1.5) * 0.8, 0, 0, TAU);
    ctx.strokeStyle = `rgba(255,255,255,${f * 0.85})`;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r + (1 - f) * r * 0.8, (r + (1 - f) * r * 0.8) * 0.8, 0, 0, TAU);
    ctx.strokeStyle = `rgba(250,204,21,${f * 0.7})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  // Counting stones get a pulsing gold ring and a light beam.
  if (opts.counting) {
    const pulse = 1 + Math.sin(now / 210) * 0.09;
    const beam = ctx.createLinearGradient(0, p.y - r * 4.2, 0, p.y);
    beam.addColorStop(0, 'rgba(250,204,21,0)');
    beam.addColorStop(1, 'rgba(250,204,21,0.28)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(p.x - r * 0.5, p.y);
    ctx.lineTo(p.x - r * 0.16, p.y - r * 4.2);
    ctx.lineTo(p.x + r * 0.16, p.y - r * 4.2);
    ctx.lineTo(p.x + r * 0.5, p.y);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r * 1.5 * pulse, r * 1.2 * pulse, 0, 0, TAU);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 4;
    ctx.setLineDash([9, 7]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

// ---------------------------------------------------------------------
// Curlers: characterful vector athletes in team kit. Poses: 'deliver'
// (lunge at the hack), 'sweep' (bent over a working broom), 'skip'
// (standing at the house, broom up, pointing the line), 'stand'.
// Drawn in screen space from a ground point and a height in px, so the
// same figure works at broadcast size and as the menu hero.
// ---------------------------------------------------------------------
function drawCurlerFigure(ctx, gx, gy, h, team, pose, now, flip = 1, active = false) {
  const t = TEAMS[team] || TEAMS.amber;
  const u = h / 100; // unit: figure is 100 units tall standing
  const bob = pose === 'sweep' ? Math.sin(now / 58) * (active ? 2.6 : 1.1) * u : 0;
  ctx.save();
  ctx.translate(gx, gy);
  ctx.scale(flip, 1);
  // Shadow.
  ctx.beginPath();
  ctx.ellipse(2 * u, 2 * u, 30 * u, 7 * u, 0, 0, TAU);
  ctx.fillStyle = 'rgba(10,35,75,0.35)';
  ctx.fill();
  const limb = (x0, y0, x1, y1, x2, y2, w, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w * u;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x0 * u, y0 * u);
    if (x2 === undefined) ctx.lineTo(x1 * u, y1 * u);
    else { ctx.lineTo(x1 * u, y1 * u); ctx.lineTo(x2 * u, y2 * u); }
    ctx.stroke();
  };
  const shoe = (x, y) => {
    ctx.fillStyle = '#f1f5f9';
    ctx.beginPath();
    ctx.roundRect((x - 4) * u, (y - 4) * u, 15 * u, 6 * u, 3 * u);
    ctx.fill();
    ctx.fillStyle = t.main;
    ctx.fillRect((x - 4) * u, (y - 1) * u, 15 * u, 2.4 * u);
  };
  const head = (x, y) => {
    ctx.beginPath(); ctx.arc(x * u, y * u, 10.5 * u, 0, TAU);
    ctx.fillStyle = '#f2c79b'; ctx.fill();
    // Team cap with brim toward facing direction.
    ctx.beginPath(); ctx.arc(x * u, (y - 1.5) * u, 10.8 * u, Math.PI * 0.92, Math.PI * 2.02);
    ctx.fillStyle = t.deep; ctx.fill();
    ctx.beginPath();
    ctx.ellipse((x + 11) * u, (y - 4) * u, 8 * u, 2.6 * u, 0.12, 0, TAU);
    ctx.fillStyle = t.main; ctx.fill();
    // Eye + determined brow.
    ctx.fillStyle = '#1e293b';
    ctx.beginPath(); ctx.arc((x + 6.5) * u, y * u, 1.5 * u, 0, TAU); ctx.fill();
  };
  const torso = (x0, y0, x1, y1, w) => {
    // Jacket as a tapered, slightly rounded quad from hips to shoulders.
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * w, ny = (dx / len) * w;
    const grad = ctx.createLinearGradient(x0 * u, y0 * u, x1 * u, y1 * u);
    grad.addColorStop(0, t.deep);
    grad.addColorStop(0.55, t.main);
    grad.addColorStop(1, t.light);
    ctx.beginPath();
    ctx.moveTo((x0 - nx * 0.82) * u, (y0 - ny * 0.82) * u);
    ctx.lineTo((x1 - nx) * u, (y1 - ny) * u);
    ctx.quadraticCurveTo((x1 + dx * 0.12) * u, (y1 + dy * 0.12) * u, (x1 + nx) * u, (y1 + ny) * u);
    ctx.lineTo((x0 + nx * 0.82) * u, (y0 + ny * 0.82) * u);
    ctx.quadraticCurveTo((x0 - dx * 0.1) * u, (y0 - dy * 0.1) * u, (x0 - nx * 0.82) * u, (y0 - ny * 0.82) * u);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,20,40,0.45)';
    ctx.lineWidth = 1.4 * u;
    ctx.stroke();
    // White chest stripe.
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 3.2 * u;
    ctx.beginPath();
    ctx.moveTo(lerp(x0, x1, 0.62) * u - nx * 0.92 * u, lerp(y0, y1, 0.62) * u - ny * 0.92 * u);
    ctx.lineTo(lerp(x0, x1, 0.62) * u + nx * 0.92 * u, lerp(y0, y1, 0.62) * u + ny * 0.92 * u);
    ctx.stroke();
  };
  const broom = (hx, hy, bx, by, working) => {
    ctx.strokeStyle = '#8a5a2b';
    ctx.lineWidth = 3.4 * u;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(hx * u, hy * u); ctx.lineTo(bx * u, by * u); ctx.stroke();
    ctx.save();
    ctx.translate(bx * u, by * u);
    ctx.rotate(working ? Math.sin(now / 58) * 0.35 : 0.1);
    ctx.fillStyle = working && active ? '#fbbf24' : t.main;
    ctx.beginPath();
    ctx.roundRect(-17 * u, -4.5 * u, 34 * u, 9 * u, 4 * u);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = -3; i <= 3; i++) ctx.fillRect((i * 4.6 - 1) * u, 4 * u, 2 * u, 5.5 * u);
    ctx.restore();
    if (working && active) {
      // Ice spray kicked up by the brush head.
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (let i = 0; i < 6; i++) {
        const ph = ((now / 130) + i * 0.37) % 1;
        ctx.beginPath();
        ctx.arc((bx + (i - 2.5) * 5 + ph * 9) * u, (by - ph * 13) * u, (2.4 - ph * 1.4) * u, 0, TAU);
        ctx.fill();
      }
    }
  };

  if (pose === 'deliver') {
    // Deep lunge: front leg bent under the chest, trail leg stretched
    // back, throwing arm reaching for the stone, broom arm braced.
    limb(-2, -34, -26, -16, -46, -3, 10, '#16283f');       // trail leg
    limb(2, -34, 20, -22, 24, -3, 10.5, '#1d3552');        // front leg
    shoe(-48, -2); shoe(24, -2);
    torso(0, -36, 22, -62, 13);
    limb(16, -58, 2, -40, -8, -14, 8, t.deep);             // broom arm down
    broom(-8, -14, -20, -3, false);
    limb(24, -60, 42, -46, 54, -26, 8.5, t.main);          // throwing arm
    ctx.beginPath(); ctx.arc(55 * u, -25 * u, 5 * u, 0, TAU);
    ctx.fillStyle = '#f2c79b'; ctx.fill();
    head(34, -72);
  } else if (pose === 'sweep') {
    const sway = Math.sin(now / 58) * (active ? 5 : 2);
    limb(-4, -46, -14, -24, -18, -3, 10, '#16283f');
    limb(4, -46, 12, -26, 18, -3, 10.5, '#1d3552');
    shoe(-20, -2); shoe(18, -2);
    torso(0, -48 + bob / u, 20, -74 + bob / u, 13);
    const brushX = 46 + sway, brushY = -4;
    limb(22, -70 + bob / u, 34, -48, brushX - 8, brushY - 16, 8.5, t.main);
    limb(14, -68 + bob / u, 24, -44, brushX - 20, brushY - 30, 8, t.deep);
    broom(brushX - 16, brushY - 24, brushX, brushY, true);
    head(30, -84 + bob / u);
  } else if (pose === 'skip') {
    limb(-3, -48, -8, -24, -10, -3, 10, '#16283f');
    limb(4, -48, 9, -24, 13, -3, 10.5, '#1d3552');
    shoe(-12, -2); shoe(13, -2);
    torso(0, -50, 3, -80, 13.5);
    // Pointing arm toward the target line (facing direction).
    limb(6, -76, 26, -72, 44, -66, 8.5, t.main);
    ctx.beginPath(); ctx.arc(46 * u, -65 * u, 5 * u, 0, TAU);
    ctx.fillStyle = '#f2c79b'; ctx.fill();
    // Broom held upright in the other hand.
    limb(-2, -76, -14, -58, -18, -38, 8, t.deep);
    broom(-18, -38, -24, -4, false);
    head(6, -92);
  } else { // stand / watch, broom resting
    limb(-3, -48, -8, -24, -10, -3, 10, '#16283f');
    limb(4, -48, 9, -24, 13, -3, 10.5, '#1d3552');
    shoe(-12, -2); shoe(13, -2);
    torso(0, -50, 2, -80, 13.5);
    limb(5, -76, 16, -58, 20, -40, 8.5, t.main);
    limb(-2, -76, -13, -60, -16, -42, 8, t.deep);
    broom(20, -40, 28, -4, false);
    head(5, -92);
  }
  ctx.restore();
}

// Place a curler in the world: ground point projected, height scaled
// by depth so near athletes tower over far ones.
function drawWorldCurler(ctx, cam, wx, wy, team, pose, now, opts = {}) {
  const p = project(cam, wx, wy);
  if (p.x < -180 || p.x > VIEW.w + 180) return;
  const h = 1.78 * p.scale * (opts.heightMul || 1);
  drawCurlerFigure(ctx, p.x, p.y, h, team, pose, now, opts.flip || 1, opts.active);
}

// The two sweepers working either side of the running stone.
function drawSweepers(ctx, cam, stone, game, now, active) {
  for (const side of [-1, 1]) {
    drawWorldCurler(ctx, cam, stone.x + 0.30, stone.y + side * 0.68,
      stone.team, 'sweep', now, { active, flip: 1 });
  }
}

// Aim prediction: glowing curl path in perspective, target ring at the
// predicted rest position, first-contact marker and projected label.
function drawAimPrediction(ctx, cam, game, now) {
  const pred = game.aim && game.aim.prediction;
  if (game.phase !== 'aim' || !pred || !Array.isArray(pred.path) || !pred.path.length) return;
  const team = game.currentTeam || game.turnTeam || 'amber';
  const pts = pred.path.map((pt) => project(cam, pt.x, pt.y));
  // Glow underlay then bright core, tapering dashes along the curl.
  for (const [w, style] of [[9, 'rgba(245,158,11,0.20)'], [4.5, 'rgba(251,191,36,0.55)']]) {
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = style;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.fillStyle = '#fff7e0';
  pts.forEach((p, i) => {
    if (i % 3) return;
    const r = (i % 9 === 0 ? 4.2 : 2.7) * (p.scale / BROADCAST_PX);
    ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.6, r), 0, TAU); ctx.fill();
  });
  // Animated pulse travelling down the line of travel.
  const pulseIdx = Math.floor((now / 16) % pts.length);
  const pp = pts[pulseIdx];
  if (pp) {
    ctx.beginPath(); ctx.arc(pp.x, pp.y, 7 * (pp.scale / BROADCAST_PX), 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fill();
  }
  const rest = pred.shot;
  if (rest && !rest.removed) {
    const p = project(cam, rest.x, rest.y);
    const r = SHEET.stoneRadius * p.scale * 1.22;
    const pulse = 1 + Math.sin(now / 200) * 0.07;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r * 1.35 * pulse, r * 1.08 * pulse, 0, 0, TAU);
    ctx.strokeStyle = TEAMS[team] ? TEAMS[team].main : '#f59e0b';
    ctx.lineWidth = 3.5;
    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
    // Ghost of the stone where it will come to rest.
    ctx.save();
    ctx.globalAlpha = 0.42;
    drawStone3D(ctx, p.x, p.y, r, team, (game.aim.spin || 0) * 2.2, { reflection: false });
    ctx.restore();
    if (game.aim.projected) {
      const label = String(game.aim.projected);
      ctx.font = `900 16px ${FONT}`;
      const w = Math.max(110, ctx.measureText(label).width + 30);
      const lx = clamp(p.x - w / 2, 12, VIEW.w - w - 12);
      const ly = clamp(p.y - r - 52, 96, VIEW.h - 90);
      panel(ctx, lx, ly, w, 34, 'rgba(255,251,235,0.94)', 10, 'rgba(217,119,6,0.6)');
      text(ctx, label, lx + w / 2, ly + 18, 16, '#92400e', 'center', 900, 0.5);
    }
  }
  if (pred.firstHit) {
    const p = project(cam, pred.firstHit.x, pred.firstHit.y);
    const s = 0.20 * p.scale;
    ctx.strokeStyle = '#e11d48';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - s, p.y - s * 0.8); ctx.lineTo(p.x + s, p.y + s * 0.8);
    ctx.moveTo(p.x + s, p.y - s * 0.8); ctx.lineTo(p.x - s, p.y + s * 0.8);
    ctx.stroke();
  }
}

// Ice spray and confetti particles supplied by main.js.
function drawParticles(ctx, cam, game) {
  for (const p of game.particles || []) {
    const life = clamp(p.life ?? 1, 0, 1);
    if (p.confetti) {
      const s = project(cam, p.x, p.y);
      const colors = ['#f59e0b', '#38bdf8', '#34d399', '#f43f5e', '#facc15', '#c4b5fd'];
      ctx.save();
      ctx.translate(s.x, s.y - (1 - life) * 30);
      ctx.rotate((p.x * 7 + p.y * 11) + life * 5);
      ctx.globalAlpha = Math.min(1, life * 1.6);
      ctx.fillStyle = colors[Math.abs(Math.floor(p.x * 13 + p.y * 7)) % colors.length];
      const w = (p.size || 3) * 2.2;
      ctx.fillRect(-w / 2, -w / 4, w, w / 2);
      ctx.restore();
    } else {
      const s = project(cam, p.x, p.y);
      ctx.fillStyle = `rgba(255,255,255,${0.85 * life})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y - (1 - life) * 14, Math.max(1, (p.size || 2) * (s.scale / BROADCAST_PX)), 0, TAU);
      ctx.fill();
    }
  }
}

// Golden trophy, drawn from shapes: cup, handles, stem, plinth, star.
function drawTrophy(ctx, cx, cy, h, now = 0) {
  const u = h / 100;
  const bob = Math.sin(now / 480) * 3 * u;
  ctx.save();
  ctx.translate(cx, cy + bob);
  const glow = ctx.createRadialGradient(0, -10 * u, 4, 0, -10 * u, 78 * u);
  glow.addColorStop(0, 'rgba(250,204,21,0.40)');
  glow.addColorStop(1, 'rgba(250,204,21,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, -10 * u, 78 * u, 0, TAU); ctx.fill();
  const gold = ctx.createLinearGradient(-34 * u, 0, 34 * u, 0);
  gold.addColorStop(0, '#b45309');
  gold.addColorStop(0.3, '#f59e0b');
  gold.addColorStop(0.52, '#fde68a');
  gold.addColorStop(0.75, '#f59e0b');
  gold.addColorStop(1, '#92400e');
  // Handles.
  ctx.strokeStyle = gold;
  ctx.lineWidth = 7 * u;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * 36 * u, -26 * u, 17 * u, side > 0 ? -1.2 : Math.PI - 1.9, side > 0 ? 1.9 : Math.PI + 1.2, side < 0);
    ctx.stroke();
  }
  // Cup body.
  ctx.beginPath();
  ctx.moveTo(-36 * u, -48 * u);
  ctx.lineTo(36 * u, -48 * u);
  ctx.quadraticCurveTo(34 * u, -6 * u, 12 * u, 6 * u);
  ctx.lineTo(-12 * u, 6 * u);
  ctx.quadraticCurveTo(-34 * u, -6 * u, -36 * u, -48 * u);
  ctx.closePath();
  ctx.fillStyle = gold;
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,53,15,0.6)';
  ctx.lineWidth = 1.6 * u;
  ctx.stroke();
  // Rim.
  ctx.beginPath();
  ctx.ellipse(0, -48 * u, 37 * u, 7 * u, 0, 0, TAU);
  ctx.fillStyle = '#fde68a';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, -48 * u, 30 * u, 4.6 * u, 0, 0, TAU);
  ctx.fillStyle = '#b45309';
  ctx.fill();
  // Star on the cup.
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const r = (i % 2 ? 7 : 16) * u;
    const x = Math.cos(a) * r, y = -26 * u + Math.sin(a) * r;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,251,235,0.92)';
  ctx.fill();
  // Stem and plinth.
  ctx.fillStyle = gold;
  ctx.fillRect(-6 * u, 6 * u, 12 * u, 16 * u);
  ctx.beginPath();
  ctx.roundRect(-24 * u, 22 * u, 48 * u, 12 * u, 4 * u);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(-30 * u, 34 * u, 60 * u, 14 * u, 4 * u);
  ctx.fillStyle = '#3f2a10';
  ctx.fill();
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(-30 * u, 34 * u, 60 * u, 3 * u);
  ctx.restore();
}

// Render-side confetti rain for celebrations (deterministic by time,
// so it works even when main.js spawns no particles).
const CONFETTI = (() => {
  const rnd = seededRng(777);
  const colors = ['#f59e0b', '#38bdf8', '#34d399', '#f43f5e', '#facc15', '#c4b5fd', '#f8fafc'];
  return Array.from({ length: 170 }, () => ({
    x: rnd() * VIEW.w, phase: rnd(), speed: 0.10 + rnd() * 0.16,
    sway: 14 + rnd() * 40, size: 5 + rnd() * 8,
    color: colors[(rnd() * colors.length) | 0], spin: rnd() * TAU,
  }));
})();

function drawConfettiRain(ctx, now) {
  const t = now / 1000;
  for (const c of CONFETTI) {
    const fall = (c.phase + t * c.speed) % 1;
    const y = -30 + fall * (VIEW.h + 60);
    const x = c.x + Math.sin(t * 1.6 + c.spin) * c.sway;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(c.spin + t * 2.4);
    ctx.globalAlpha = fall > 0.92 ? (1 - fall) / 0.08 : 0.95;
    ctx.fillStyle = c.color;
    ctx.fillRect(-c.size / 2, -c.size / 4, c.size, c.size / 2);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------
// Broadcast HUD: score bug, mode pill, stones-left dots, commentary
// subtitle bar and the compact shot panel. Deliberately minimal so
// the ice stays the picture.
// ---------------------------------------------------------------------
function teamLabel(game, team) {
  if (game.mode === 'hotseat') return team === 'amber' ? 'P1 · AMB' : 'P2 · AZU';
  return TEAMS[team].short;
}

// Puzzle/daily throw state, derived from the fields main.js already
// publishes (order/turnIndex/thrown + attempts). Returns null in match
// modes. `remaining` counts the stone about to be delivered while
// aiming, matching main.js's "N stones left" phase label.
function challengeInfo(game) {
  if (game.mode !== 'puzzle' && game.mode !== 'daily') return null;
  const src = game.mode === 'puzzle' ? game.puzzle : game.daily;
  const total = (Array.isArray(game.order) && game.order.length)
    || (src && src.stonesToThrow)
    || (game.mode === 'daily' ? 2 : 1);
  const thrown = (game.thrown && game.thrown.amber) || 0;
  return {
    total,
    thrown: clamp(thrown, 0, total),
    remaining: clamp(total - thrown, 0, total),
    attempts: Math.max(1, (src && src.attempts) || 1),
  };
}

function drawBroadcastScoreBug(ctx, game, yOff = 0) {
  const m = game.match;
  const challenge = challengeInfo(game);
  // Layout zones (panel 28..592, mode pill starts 606): amber label
  // 62..146, scores centred 200/280, azure label 308..392, divider
  // 456, end/hammer zone 456..592 — wide enough that "END 4/6" and
  // "● AZU HAMMER" never clip each other or the AZU label.
  const x = 28, y = 20 + yOff, h = 62;
  panel(ctx, x, y, 564, h, 'rgba(4,14,32,0.92)', 14, 'rgba(148,197,255,0.35)');
  const block = (team, alignRight) => {
    const t = TEAMS[team];
    ctx.fillStyle = t.main;
    ctx.beginPath();
    ctx.roundRect(alignRight ? x + 374 : x + 14, y + 8, 10, h - 16, 5);
    ctx.fill();
    const label = teamLabel(game, team);
    const lx = alignRight ? x + 364 : x + 34;
    fitText(ctx, label, lx, y + h / 2 + 1, 23, 84,
      '#f8fafc', alignRight ? 'right' : 'left', 900, 1);
    // Gold underline marks the hammer team (match modes only).
    if (!challenge && m.hammer === team) {
      ctx.font = `900 23px ${FONT}`;
      const w = Math.min(84, ctx.measureText(label).width + label.length);
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.roundRect(alignRight ? lx - w : lx, y + h - 11, w, 4, 2);
      ctx.fill();
    }
  };
  block('amber', false);
  text(ctx, String(m.score.amber ?? 0), x + 172, y + h / 2 + 2, 40, TEAMS.amber.light, 'center', 900);
  text(ctx, '—', x + 212, y + h / 2, 24, '#64748b', 'center', 900);
  text(ctx, String(m.score.azure ?? 0), x + 252, y + h / 2 + 2, 40, TEAMS.azure.light, 'center', 900);
  block('azure', true);
  // End / challenge indicator.
  ctx.fillStyle = 'rgba(148,197,255,0.25)';
  ctx.fillRect(x + 428, y + 10, 1.5, h - 20);
  const cx = x + 496;
  if (challenge) {
    // No ends or hammer in a challenge: show try + stones remaining.
    fitText(ctx, game.mode === 'puzzle' ? `TRY ${challenge.attempts}` : 'DAILY',
      cx, y + 22, 20, 124, '#f0f9ff', 'center', 900);
    fitText(ctx, `${challenge.remaining} OF ${challenge.total} LEFT`,
      cx, y + 45, 14, 124, '#facc15', 'center', 800, 0.5);
  } else {
    const endLabel = m.extraEnd ? 'EXTRA' : `END ${Math.min(m.end || 1, m.endsTotal || 6)}/${m.endsTotal || 6}`;
    fitText(ctx, endLabel, cx, y + 22, 20, 124, '#f0f9ff', 'center', 900);
    if (m.hammer) {
      fitText(ctx, `● ${TEAMS[m.hammer].short} HAMMER`, cx, y + 45, 14, 124, '#facc15', 'center', 800, 0.5);
    }
  }
}

function modePillText(game) {
  const opp = game.opponent;
  switch (game.mode) {
    case 'tournament': {
      const round = game.tournament ? `ROUND ${(game.tournament.round || 0) + 1}/5` : 'TOURNAMENT';
      return [round, opp ? `vs ${opp.name}` : 'Win the trophy'];
    }
    case 'puzzle': {
      const pz = game.puzzle;
      return [pz ? `PUZZLE ${(pz.index || 0) + 1}/${pz.total || 12}` : 'PUZZLES',
        pz ? pz.title || 'One stone. Make it count.' : 'One stone. Make it count.'];
    }
    case 'hotseat': return ['2P HOTSEAT', 'Amber vs Azure, one keyboard'];
    case 'daily': return ['DAILY SEED', (game.daily && (game.daily.targetLabel || game.daily.dateLabel)) || 'A new house every day'];
    default: return ['EXHIBITION', `${game.difficultyLabel || 'Pro'} AI skip`];
  }
}

function drawModePill(ctx, game, yOff = 0) {
  const [top, sub] = modePillText(game);
  // 606..1148: clear of the score bug (ends 592) and mute button (1164).
  panel(ctx, 606, 20 + yOff, 542, 62, 'rgba(4,14,32,0.82)', 14, 'rgba(148,197,255,0.22)');
  // LIVE dot.
  ctx.beginPath(); ctx.arc(636, 41 + yOff, 6, 0, TAU);
  ctx.fillStyle = '#f43f5e'; ctx.fill();
  text(ctx, 'LIVE', 650, 42 + yOff, 13, '#fda4af', 'left', 900, 1.5);
  // Title and phase label get disjoint zones (714..914 / 932..1132)
  // so long copy shrinks instead of overlapping.
  fitText(ctx, top, 714, 41 + yOff, 21, 200, '#f0f9ff', 'left', 900, 1);
  fitText(ctx, game.phaseLabel || sub, 1132, 41 + yOff, 16, 200, '#bae6fd', 'right', 700);
  fitText(ctx, sub, 636, 65 + yOff, 14.5, 496, '#94a3b8', 'left', 600);
}

function drawStonesLeft(ctx, game) {
  const x = 28, y = 94;
  panel(ctx, x, y, 316, 56, 'rgba(4,14,32,0.78)', 12, 'rgba(148,197,255,0.18)');
  const challenge = challengeInfo(game);
  if (challenge) {
    // One/two-stone challenge: attempts + stones remaining, not the
    // 8+8 end dots (which are meaningless here).
    const { total, remaining, attempts } = challenge;
    fitText(ctx, `${remaining} OF ${total} STONE${total > 1 ? 'S' : ''} LEFT`,
      x + 14, y + 17, 17, 200, '#f0f9ff', 'left', 900, 0.5);
    text(ctx, `Attempt ${attempts}`, x + 14, y + 41, 14.5, '#fde68a', 'left', 800);
    // Remaining-stone pips, right-aligned in the panel.
    for (let i = 0; i < total; i++) {
      const cx = x + 316 - 24 - (total - 1 - i) * 32;
      ctx.beginPath(); ctx.arc(cx, y + 28, 11, 0, TAU);
      ctx.fillStyle = i < remaining ? TEAMS.amber.main : 'rgba(71,85,105,0.35)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(226,232,240,0.45)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (i < remaining) {
        ctx.beginPath(); ctx.arc(cx, y + 28, 4.5, 0, TAU);
        ctx.fillStyle = '#f8fafc'; ctx.fill();
      }
    }
  } else {
    for (const [row, team] of [[0, 'amber'], [1, 'azure']]) {
      const ry = y + 16 + row * 25;
      text(ctx, TEAMS[team].short, x + 14, ry, 13.5, TEAMS[team].light, 'left', 900);
      const thrown = (game.thrown && game.thrown[team]) || 0;
      for (let i = 0; i < STONES_PER_END; i++) {
        const cx = x + 76 + i * 30;
        ctx.beginPath(); ctx.arc(cx, ry, 10, 0, TAU);
        ctx.fillStyle = i < thrown ? 'rgba(71,85,105,0.35)' : TEAMS[team].main;
        ctx.fill();
        ctx.strokeStyle = 'rgba(226,232,240,0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        if (i >= thrown) {
          ctx.beginPath(); ctx.arc(cx, ry, 4, 0, TAU);
          ctx.fillStyle = '#f8fafc'; ctx.fill();
        }
      }
    }
  }
  // Lying-shot readout under the dots.
  const lying = lyingShot(game.stones || []);
  const msg = lying
    ? `${TEAMS[lying.team].name} lying ${lying.counting} · shot stone ${(lying.distance * 100).toFixed(0)} cm out`
    : 'House empty — first counter takes shot';
  panel(ctx, x, y + 62, 316, 32, 'rgba(4,14,32,0.66)', 10, 'rgba(148,197,255,0.14)');
  fitText(ctx, msg, x + 14, y + 79, 14, 290, '#e0f2fe', 'left', 700);
}

function drawPuzzleGoalBar(ctx, game) {
  const challenge = challengeInfo(game);
  if (!challenge) return;
  const isPuzzle = game.mode === 'puzzle';
  const goal = isPuzzle
    ? (game.puzzle && (game.puzzle.goal || game.puzzle.title)) || 'Make the shot'
    : (game.daily && (game.daily.targetLabel || game.daily.title)) || 'Make the shot';
  // 194..248: below the lying readout (ends 188) and clear of the
  // banner, which now sits at y=254. Long goals wrap to two lines
  // instead of shrinking to illegibility.
  panel(ctx, 28, 194, 600, 54, 'rgba(30,20,4,0.88)', 12, 'rgba(250,204,21,0.45)');
  text(ctx, isPuzzle ? 'GOAL' : 'TARGET', 46, 221, 13, '#facc15', 'left', 900, 1.5);
  const lines = wrapLines(ctx, goal, 408, 16.5, 800, 2);
  const startY = 221 - ((lines.length - 1) * 20) / 2;
  lines.forEach((line, i) => text(ctx, line, 118, startY + i * 20, 16.5, '#fef3c7', 'left', 800));
  text(ctx, `try ${challenge.attempts}`, 612, 221, 14, '#fde68a', 'right', 700);
}

function drawOpponentCard(ctx, game, now) {
  const opp = game.opponent;
  if (!opp || (game.phase !== 'ai-thinking' && game.mode !== 'tournament')) return;
  if (game.phase !== 'ai-thinking' && game.phase !== 'aim') return;
  const x = 916, y = 94, w = 336, h = opp.quote ? 118 : 92;
  panel(ctx, x, y, w, h, 'rgba(6,17,38,0.92)', 14, 'rgba(56,189,248,0.45)');
  drawStone3D(ctx, x + 40, y + 42, 24, 'azure', 0.7, { reflection: false });
  fitText(ctx, opp.name || 'Azure Skip', x + 76, y + 30, 23, w - 92, '#f0f9ff', 'left', 900);
  const sub = [opp.nickname ? `“${opp.nickname}”` : '', opp.style || '', opp.difficultyLabel || '']
    .filter(Boolean).join(' · ');
  fitText(ctx, sub, x + 76, y + 56, 14.5, w - 92, '#7dd3fc', 'left', 700);
  if (opp.quote) {
    wrapText(ctx, `“${opp.quote}”`, x + 18, y + 86, w - 36, 15.5, '#cbd5e1', 20, 600, 2);
  }
  if (game.phase === 'ai-thinking') {
    const dots = '.'.repeat(1 + Math.floor(now / 380) % 3);
    text(ctx, `reading the ice${dots}`, x + w - 16, y + h - 16, 13.5, '#94a3b8', 'right', 700);
  }
}

// Broadcast commentary subtitle bar, bottom-left.
function drawCommentaryBar(ctx, game) {
  const line = game.commentary
    || (game.aiPlan && game.phase !== 'aim' ? `Azure skip: “${game.aiPlan.text}”` : '')
    || game.tip
    || game.phaseLabel
    || '';
  if (!line) return;
  const x = 28, y = 700, w = 828, h = 64;
  panel(ctx, x, y, w, h, 'rgba(3,10,24,0.88)', 14, 'rgba(148,197,255,0.25)');
  ctx.fillStyle = '#f43f5e';
  ctx.beginPath(); ctx.roundRect(x, y, 8, h, 4); ctx.fill();
  text(ctx, 'BROADCAST', x + 24, y + 20, 12, '#fda4af', 'left', 900, 2);
  // Ellipsise rather than shrink/spill: the bar ends at x=856, clear
  // of the shot panel (884) and end-over replay/next button (1004).
  fitEllipsis(ctx, line, x + 24, y + 44, 20, w - 48, '#f1f5f9', 'left', 700, 15);
}

// Compact shot panel, bottom-right: weight meter, curl, deliver.
function drawShotPanel(ctx, game) {
  if (!['aim', 'sliding', 'ai-thinking'].includes(game.phase)) return;
  const aiming = game.phase === 'aim';
  const sliding = game.phase === 'sliding';
  panel(ctx, 884, 548, 368, 216, 'rgba(4,14,32,0.90)', 16, 'rgba(148,197,255,0.28)');
  const speed = sliding && game.delivered
    ? Math.hypot(game.delivered.vx || 0, game.delivered.vy || 0)
    : (game.aim && game.aim.speed) || 2.23;
  const weight = [...WEIGHTS].reverse().find((w) => speed >= w.speed - 0.14) || WEIGHTS[0];
  text(ctx, aiming ? 'CALL THE WEIGHT' : sliding ? 'STONE AWAY' : 'AZURE TO PLAY',
    904, 572, 14, '#7dd3fc', 'left', 900, 1.5);
  text(ctx, sliding ? `${(speed * 3.6).toFixed(1)} km/h` : weight.name.toUpperCase(),
    1232, 574, 24, '#fde68a', 'right', 900);
  // Weight meter with named zones.
  const mx = 904, mw = 328, my = 592;
  const zoneColors = ['#38bdf8', '#34d399', '#facc15', '#fb923c', '#f43f5e'];
  WEIGHTS.forEach((w, i) => {
    const lo = i === 0 ? MIN_SPEED : (WEIGHTS[i - 1].speed + w.speed) / 2;
    const hi = i === WEIGHTS.length - 1 ? MAX_SPEED : (w.speed + WEIGHTS[i + 1].speed) / 2;
    const x0 = mx + (lo - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) * mw;
    const x1 = mx + (hi - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) * mw;
    ctx.fillStyle = zoneColors[i];
    ctx.globalAlpha = weight === w ? 1 : 0.55;
    ctx.beginPath();
    ctx.roundRect(x0, my, Math.max(4, x1 - x0 - 2), 15, 4);
    ctx.fill();
    ctx.globalAlpha = 1;
    fitText(ctx, w.name, (x0 + x1) / 2, my + 27, 11.5, x1 - x0 + 14, '#cbd5e1', 'center', 700);
  });
  const needleX = mx + (clamp(speed, MIN_SPEED, MAX_SPEED) - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) * mw;
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(needleX, my - 5); ctx.lineTo(needleX - 7, my - 17); ctx.lineTo(needleX + 7, my - 17);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(needleX - 1.5, my - 4, 3, 23);
  // Sweep stamina, a thin bar under the meter.
  const stamina = clamp((game.sweep && game.sweep.stamina) ?? 1, 0, 1);
  ctx.beginPath(); ctx.roundRect(mx, 628, mw, 6, 3);
  ctx.fillStyle = 'rgba(30,48,80,0.9)'; ctx.fill();
  ctx.beginPath(); ctx.roundRect(mx, 628, mw * stamina, 6, 3);
  ctx.fillStyle = game.sweep && game.sweep.active ? '#facc15' : '#38bdf8'; ctx.fill();
  // Curl selector and the big deliver / sweep button.
  const spin = (game.aim && game.aim.spin) || 0;
  button(ctx, game, BUTTONS.curlUp, '↺ CURL', { active: spin < -0.15, disabled: !aiming, size: 17 });
  button(ctx, game, BUTTONS.curlStraight, 'STRAIGHT', { active: Math.abs(spin) <= 0.15, disabled: !aiming, size: 16 });
  button(ctx, game, BUTTONS.curlDown, 'CURL ↻', { active: spin > 0.15, disabled: !aiming, size: 17 });
  if (aiming) button(ctx, game, BUTTONS.throwBtn, 'DELIVER  ·  SPACE', { primary: true, size: 24 });
  else if (sliding) {
    const active = game.sweep && game.sweep.active;
    button(ctx, game, BUTTONS.throwBtn, active ? 'SWEEPING! HURRY HARD!' : 'HOLD TO SWEEP',
      { primary: !!active, size: 23 });
  } else button(ctx, game, BUTTONS.throwBtn, (game.phaseLabel || 'AZURE THINKING').toUpperCase(),
    { disabled: true, size: 20 });
}

function drawBanner(ctx, game, now) {
  // The champion card carries the message on match-over; a banner
  // behind it only showed clipped fragments on both sides.
  if (!game.banner || game.phase === 'match-over') return;
  const label = String(game.banner);
  ctx.font = `900 34px ${FONT}`;
  const w = clamp(ctx.measureText(label).width + 84, 380, 1060);
  // y=254 sits over the far boards, below the whole HUD column
  // (score bug / stones / lying readout / goal bar end at 248) and
  // the opponent card (ends 212), so it never covers HUD text.
  const x = 640 - w / 2, y = 254;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 24;
  panel(ctx, x, y, w, 64, 'rgba(4,16,38,0.92)', 16, 'rgba(250,204,21,0.55)');
  ctx.restore();
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(x, y + 10, 7, 44);
  ctx.fillRect(x + w - 7, y + 10, 7, 44);
  fitText(ctx, label, 640, y + 34, 34, w - 60, '#fde68a', 'center', 900, 1);
}

// Slow-motion replay: letterbox bars, REPLAY bug, caption.
function drawReplayOverlay(ctx, game, now) {
  if (game.phase !== 'replay') return;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, VIEW.w, 64);
  ctx.fillRect(0, VIEW.h - 64, VIEW.w, 64);
  const blink = Math.sin(now / 300) > -0.2;
  if (blink) {
    ctx.beginPath(); ctx.arc(52, 32, 9, 0, TAU);
    ctx.fillStyle = '#f43f5e'; ctx.fill();
  }
  text(ctx, 'REPLAY', 74, 33, 30, '#f8fafc', 'left', 900, 4);
  // Right edge 1148 keeps clear of the mute/help buttons (1164+),
  // which are drawn over the letterbox on every screen.
  text(ctx, 'SLOW MOTION', 1148, 33, 16, '#94a3b8', 'right', 800, 3);
  fitText(ctx, game.replayLabel || game.commentary || 'Watch it curl…',
    640, VIEW.h - 32, 24, 1100, '#e2e8f0', 'center', 700);
}

// ---------------------------------------------------------------------
// Menu poster — the cover screenshot. Huge type, giant hero stone and
// curler, aurora overhead, four mode cards and the exhibition row.
// Designed to stay legible downscaled to 768x480: few words, high
// contrast, everything big.
// ---------------------------------------------------------------------
function drawModeCardIcon(ctx, kind, cx, cy, accent, now) {
  if (kind === 'tournament') {
    drawTrophy(ctx, cx, cy + 6, 74, now);
  } else if (kind === 'puzzles') {
    // Target rings with a stone on the button.
    for (const [r, color] of [[34, '#1d4ed8'], [24, '#f8fafc'], [15, '#e11d48']]) {
      ctx.beginPath(); ctx.ellipse(cx, cy, r, r * 0.78, 0, 0, TAU);
      ctx.fillStyle = color; ctx.fill();
    }
    drawStone3D(ctx, cx + 8, cy - 4, 15, 'amber', 0.6, { reflection: false });
  } else if (kind === 'hotseat') {
    drawStone3D(ctx, cx - 26, cy + 4, 27, 'amber', 0.5, { reflection: false });
    drawStone3D(ctx, cx + 28, cy + 4, 27, 'azure', 2.4, { reflection: false });
    text(ctx, 'VS', cx, cy - 26, 19, accent, 'center', 900);
  } else { // daily: rising sun over a calendar page
    panel(ctx, cx - 30, cy - 30, 60, 62, 'rgba(248,250,252,0.96)', 8, 'rgba(15,40,80,0.4)');
    ctx.fillStyle = '#e11d48';
    ctx.beginPath(); ctx.roundRect(cx - 30, cy - 30, 60, 16, 8); ctx.fill();
    ctx.fillRect(cx - 30, cy - 22, 60, 8);
    const sun = ctx.createRadialGradient(cx, cy + 12, 2, cx, cy + 12, 22);
    sun.addColorStop(0, '#fef3c7'); sun.addColorStop(1, '#f59e0b');
    ctx.beginPath(); ctx.arc(cx, cy + 12, 15, 0, TAU);
    ctx.fillStyle = sun; ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + now / 4000;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 19, cy + 12 + Math.sin(a) * 19);
      ctx.lineTo(cx + Math.cos(a) * 25, cy + 12 + Math.sin(a) * 25);
      ctx.stroke();
    }
  }
}

function drawMenuPoster(ctx, game, now) {
  // Hero scene: perspective ice strip behind the cards, house at right.
  const cam = { ...CAMERA_PRESETS.cover, mode: 'cover', shakeX: 0, shakeY: 0 };
  drawPerspectiveSheet(ctx, cam, game, now);
  drawFloodlightCones(ctx, now);
  // House close-up glow at right with an azure stone sitting pretty.
  const tee = project(cam, SHEET.teeX, 0);
  drawStone3D(ctx, tee.x + 26, tee.y - 6, 40, 'azure', 1.1);
  drawStone3D(ctx, tee.x - 84, tee.y + 34, 34, 'amber', 2.6);
  // Giant hero stone, foreground left.
  drawStone3D(ctx, 238, 392, 118, 'amber', 0.55);
  // Hero curler mid-delivery, centre stage.
  drawCurlerFigure(ctx, 566, 478, 252, 'amber', 'deliver', now, 1, false);
  drawStone3D(ctx, 566 + 128, 478 - 8, 42, 'amber', 0.9);
  // Azure skip pointing from the house.
  drawCurlerFigure(ctx, 1052, 452, 178, 'azure', 'skip', now, -1, false);
  // Trophy glinting top-right of the hero band.
  drawTrophy(ctx, 1178, 322, 104, now);

  // Title block. Italic, skewed, gradient-filled — poster type.
  const titleGrad = ctx.createLinearGradient(0, 40, 0, 160);
  titleGrad.addColorStop(0, '#ffffff');
  titleGrad.addColorStop(0.55, '#bae6fd');
  titleGrad.addColorStop(1, '#34d399');
  ctx.save();
  // Sized/centred so the A clears the achievements pill (ends x=248)
  // and the final T clears the moon (starts x=1126) and mute button.
  ctx.translate(660, 104);
  ctx.transform(1, 0, -0.07, 1, 0, 0);
  ctx.font = `italic 900 98px ${FONT}`;
  try { ctx.letterSpacing = '3px'; } catch { /* ignore */ }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(52,255,190,0.45)';
  ctx.shadowBlur = 34;
  ctx.fillStyle = titleGrad;
  ctx.fillText('AURORA SHEET', 0, 0);
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(186,230,253,0.55)';
  ctx.strokeText('AURORA SHEET', 0, 0);
  ctx.restore();
  // Subtitle + tagline sit on a dark broadcast strap: without it the
  // tagline landed on the crowd bank and was unreadable.
  panel(ctx, 232, 158, 816, 92, 'rgba(3,10,24,0.78)', 18, 'rgba(148,197,255,0.20)');
  text(ctx, 'C H A M P I O N S H I P   C U R L I N G', 640, 190, 37, '#fcd34d', 'center', 900);
  text(ctx, 'Draw · Guard · Take out — under the northern lights', 640, 228, 19, '#e2e8f0', 'center', 600);

  // Achievements pill, top-left — kept above the title's cap height
  // (pill bottom y=60, title top ~y=69) so it never touches the A.
  const unlocked = game.achievementsUnlocked || 0;
  const total = game.achievementTotal || 12;
  panel(ctx, 24, 14, 224, 46, 'rgba(4,14,32,0.88)', 23, 'rgba(250,204,21,0.5)');
  drawTrophy(ctx, 52, 44, 34, now);
  text(ctx, `★ ${unlocked} / ${total}`, 80, 31, 20, '#fde68a', 'left', 900);
  text(ctx, 'ACHIEVEMENTS', 80, 50, 11, '#94a3b8', 'left', 800, 1.5);

  // Four mode cards.
  const dailySub = game.daily && game.daily.dateLabel
    ? game.daily.dateLabel : 'A new house every day';
  const cards = [
    [BUTTONS.menuTournament, 'tournament', 'TOURNAMENT', '5 AI rivals · win the trophy', '#f59e0b'],
    [BUTTONS.menuPuzzles, 'puzzles', 'PUZZLES', '12 one-stone puzzles', '#34d399'],
    [BUTTONS.menuHotseat, 'hotseat', '2P HOTSEAT', '2 players, one keyboard', '#38bdf8'],
    [BUTTONS.menuDaily, 'daily', 'DAILY SEED', dailySub, '#c4b5fd'],
  ];
  for (const [r, kind, title, sell, accent] of cards) {
    const hot = hovered(game, r);
    ctx.save();
    ctx.shadowColor = hot ? accent : 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = hot ? 30 : 16;
    panel(ctx, r.x, r.y, r.w, r.h, hot ? 'rgba(10,26,54,0.97)' : 'rgba(6,17,38,0.94)', 20,
      hot ? accent : 'rgba(148,197,255,0.30)');
    ctx.restore();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, 8, 4);
    ctx.fill();
    drawModeCardIcon(ctx, kind, r.x + r.w / 2, r.y + 52, accent, now);
    fitText(ctx, title, r.x + r.w / 2, r.y + 104, 29, r.w - 24, '#f8fafc', 'center', 900, 1);
    fitText(ctx, sell, r.x + r.w / 2, r.y + 130, 17.5, r.w - 24, '#cbd5e1', 'center', 600);
  }

  // Exhibition row: play, AI difficulty, ends.
  text(ctx, 'EXHIBITION MATCH', 60, 582, 13, '#7dd3fc', 'left', 900, 2);
  text(ctx, 'AI SKIP', 476, 582, 13, '#94a3b8', 'left', 900, 2);
  text(ctx, 'ENDS', 904, 582, 13, '#94a3b8', 'left', 900, 2);
  button(ctx, game, BUTTONS.play, '▶  PLAY EXHIBITION', { primary: true, size: 27 });
  button(ctx, game, BUTTONS.diffClub, 'CLUB', { active: game.difficulty === 'club', size: 21 });
  button(ctx, game, BUTTONS.diffPro, 'PRO', { active: game.difficulty === 'pro', size: 21 });
  button(ctx, game, BUTTONS.diffWorld, 'WORLD', { active: game.difficulty === 'world', size: 21 });
  button(ctx, game, BUTTONS.ends4, '4', { active: game.endsChoice === 4, size: 26 });
  button(ctx, game, BUTTONS.ends6, '6', { active: game.endsChoice === 6, size: 26 });
  button(ctx, game, BUTTONS.ends8, '8', { active: game.endsChoice === 8, size: 26 });
  text(ctx, 'Mouse aims · wheel sets weight · Q/E curl · SPACE deliver & sweep · H help',
    640, 706, 17, '#94a3b8', 'center', 600);
  text(ctx, 'Real curling rules: hammer, free guards, hog line, extra end if tied',
    640, 736, 15.5, '#64748b', 'center', 600);
}

// ---------------------------------------------------------------------
// Tournament ladder: five rivals, W/L marks, current match lit up.
// ---------------------------------------------------------------------
function drawTournamentLadder(ctx, game, now) {
  ctx.fillStyle = 'rgba(3,8,22,0.66)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  button(ctx, game, BUTTONS.back, '← MENU', { size: 19 });
  text(ctx, 'CHAMPIONSHIP TOURNAMENT', 640, 58, 46, '#f0f9ff', 'center', 900, 2);
  text(ctx, 'Beat five AI skips. Lift the trophy.', 640, 96, 19, '#bae6fd', 'center', 600);
  const tour = game.tournament || {};
  const opponents = Array.isArray(tour.opponents) && tour.opponents.length
    ? tour.opponents
    : Array.from({ length: 5 }, (_, i) => ({ name: `RIVAL ${i + 1}`, nickname: '', style: '', difficultyLabel: '' }));
  const results = Array.isArray(tour.results) ? tour.results : [];
  const current = tour.round || 0;
  const x = 300, w = 920, rowH = 78, gap = 10, y0 = 128;
  opponents.slice(0, 5).forEach((opp, i) => {
    const y = y0 + i * (rowH + gap);
    const isCurrent = i === current && !tour.champion;
    const result = results[i];
    ctx.save();
    if (isCurrent) { ctx.shadowColor = 'rgba(245,158,11,0.65)'; ctx.shadowBlur = 26; }
    panel(ctx, x, y, w, rowH,
      isCurrent ? 'rgba(46,30,6,0.96)' : 'rgba(6,17,38,0.92)', 16,
      isCurrent ? '#f59e0b' : 'rgba(148,197,255,0.25)');
    ctx.restore();
    // Round number / result badge.
    ctx.beginPath();
    ctx.arc(x + 46, y + rowH / 2, 27, 0, TAU);
    ctx.fillStyle = result === true ? '#059669' : result === false ? '#be123c'
      : isCurrent ? '#f59e0b' : 'rgba(30,48,80,0.95)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    text(ctx, result === true ? 'W' : result === false ? 'L' : String(i + 1),
      x + 46, y + rowH / 2 + 1, 26, '#fff', 'center', 900);
    drawStone3D(ctx, x + 112, y + rowH / 2 + 2, 25, 'azure', 0.4 + i, { reflection: false });
    const name = opp.name || `RIVAL ${i + 1}`;
    fitText(ctx, opp.nickname ? `${name}  “${opp.nickname}”` : name,
      x + 152, y + 28, 27, 520, isCurrent ? '#fde68a' : '#f1f5f9', 'left', 900);
    fitText(ctx, opp.style || '', x + 152, y + 56, 16.5, 520, '#94a3b8', 'left', 600);
    if (opp.difficultyLabel) {
      // Pill on the row's top line, status on the bottom line: side by
      // side at mid-height they overlapped on the current row.
      panel(ctx, x + w - 196, y + 12, 128, 36, 'rgba(8,47,73,0.9)', 18, 'rgba(56,189,248,0.5)');
      fitText(ctx, opp.difficultyLabel.toUpperCase(), x + w - 132, y + 31, 16, 116, '#7dd3fc', 'center', 900, 1);
    }
    if (isCurrent) text(ctx, 'NEXT MATCH ▶', x + w - 24, y + 60, 17, '#fbbf24', 'right', 900, 1);
    else if (result === true) text(ctx, 'BEATEN', x + w - 24, y + 60, 16, '#34d399', 'right', 900, 1);
    else if (result === false) text(ctx, 'LOST', x + w - 24, y + 60, 16, '#fb7185', 'right', 900, 1);
    else text(ctx, i === 4 ? 'FINAL' : 'LOCKED', x + w - 24, y + 60, 16, '#64748b', 'right', 900, 1);
  });
  drawTrophy(ctx, 150, 420, 190, now);
  text(ctx, tour.champion ? 'CHAMPION!' : 'THE TROPHY', 150, 548, 20, '#fde68a', 'center', 900, 2);
  if (!tour.champion) {
    const next = opponents[current];
    button(ctx, game, BUTTONS.play,
      next ? `▶ PLAY ${String(next.name || 'NEXT MATCH').toUpperCase()}` : '▶ PLAY NEXT MATCH',
      { primary: true, size: 24 });
  } else {
    button(ctx, game, BUTTONS.play, '▶ PLAY AGAIN', { primary: true, size: 25 });
  }
  const wins = results.filter((r) => r === true).length;
  text(ctx, `${wins} of ${opponents.length} rivals beaten`, 900, 632, 19, '#cbd5e1', 'center', 700);
}

// ---------------------------------------------------------------------
// Puzzle grid: twelve one-stone challenges with solved checks.
// ---------------------------------------------------------------------
function drawPuzzleGrid(ctx, game, now) {
  ctx.fillStyle = 'rgba(3,8,22,0.66)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  button(ctx, game, BUTTONS.back, '← MENU', { size: 19 });
  text(ctx, 'PUZZLE CHALLENGES', 640, 58, 46, '#f0f9ff', 'center', 900, 2);
  text(ctx, 'One stone. One perfect shot. Twelve houses to crack.', 640, 96, 19, '#a7f3d0', 'center', 600);
  const pz = game.puzzle || {};
  const tiles = Array.isArray(pz.tiles) && pz.tiles.length ? pz.tiles
    : Array.isArray(game.puzzleTiles) ? game.puzzleTiles : null;
  const total = pz.total || 12;
  const solvedSet = new Set(Array.isArray(pz.solvedList) ? pz.solvedList : []);
  const cols = 4, tileW = 272, tileH = 132, gapX = 24, gapY = 18, x0 = 60, y0 = 132;
  for (let i = 0; i < Math.min(total, 12); i++) {
    const x = x0 + (i % cols) * (tileW + gapX);
    const y = y0 + Math.floor(i / cols) * (tileH + gapY);
    const tile = tiles && tiles[i] ? tiles[i] : {};
    const solved = tile.solved || solvedSet.has(i) || (pz.solved && i === pz.index);
    const isCurrent = i === (pz.index || 0);
    ctx.save();
    if (isCurrent) { ctx.shadowColor = 'rgba(52,211,153,0.6)'; ctx.shadowBlur = 24; }
    panel(ctx, x, y, tileW, tileH, 'rgba(6,24,20,0.94)', 18,
      isCurrent ? '#34d399' : solved ? 'rgba(52,211,153,0.55)' : 'rgba(148,197,255,0.25)');
    ctx.restore();
    text(ctx, String(i + 1).padStart(2, '0'), x + 22, y + 30, 24,
      solved ? '#34d399' : '#64748b', 'left', 900);
    if (solved) {
      ctx.beginPath(); ctx.arc(x + tileW - 34, y + 32, 19, 0, TAU);
      ctx.fillStyle = '#059669'; ctx.fill();
      text(ctx, '✓', x + tileW - 34, y + 33, 24, '#fff', 'center', 900);
    }
    // Mini house diagram for the tile.
    const hx = x + tileW - 52, hy = y + tileH - 40;
    for (const [r, color] of [[30, '#1d4ed8'], [21, '#f8fafc'], [12, '#e11d48']]) {
      ctx.beginPath(); ctx.ellipse(hx, hy, r, r * 0.72, 0, 0, TAU);
      ctx.fillStyle = color; ctx.globalAlpha = 0.9; ctx.fill(); ctx.globalAlpha = 1;
    }
    drawStone3D(ctx, hx - 14, hy + 4, 11, i % 2 ? 'azure' : 'amber', i, { reflection: false });
    fitText(ctx, tile.title || `Puzzle ${i + 1}`, x + 22, y + 66, 23, tileW - 110, '#f1f5f9', 'left', 900);
    wrapText(ctx, tile.goal || 'Make the shot', x + 22, y + 94, tileW - 104, 15, '#94a3b8', 19, 600, 2);
  }
  const solvedCount = tiles ? tiles.filter((t) => t && t.solved).length : solvedSet.size;
  text(ctx, `${solvedCount} / ${total} solved`, 60, 732, 20, '#a7f3d0', 'left', 800);
  button(ctx, game, BUTTONS.puzzleNext, '▶ PLAY PUZZLE', { primary: true, size: 22 });
}

// ---------------------------------------------------------------------
// Victory celebration / match-over card, with trophy and confetti.
// ---------------------------------------------------------------------
function drawVictoryCelebration(ctx, game, now) {
  const champion = !!(game.tournament && game.tournament.champion);
  const puzzleSolved = game.mode === 'puzzle' && game.puzzle && game.puzzle.solved;
  const won = champion || puzzleSolved || game.winner === 'amber'
    || (game.celebration && game.winner !== 'azure');
  if (game.celebration || champion) drawConfettiRain(ctx, now);
  ctx.fillStyle = 'rgba(3,8,22,0.58)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  const x = 330, y = 118, w = 620, h = 540;
  ctx.save();
  ctx.shadowColor = won ? 'rgba(250,204,21,0.45)' : 'rgba(56,189,248,0.35)';
  ctx.shadowBlur = 44;
  panel(ctx, x, y, w, h, 'rgba(6,17,38,0.97)', 24, won ? 'rgba(250,204,21,0.65)' : 'rgba(56,189,248,0.5)');
  ctx.restore();
  if (won) drawTrophy(ctx, 640, y + 128, 168, now);
  else drawStone3D(ctx, 640, y + 104, 56, 'azure', 0.8);
  let headline;
  if (champion) headline = 'CHAMPION!';
  else if (puzzleSolved) headline = 'PUZZLE SOLVED!';
  else if (game.mode === 'hotseat') headline = game.winner === 'azure' ? 'P2 · AZURE WINS' : 'P1 · AMBER WINS';
  else if (game.mode === 'tournament' && won) headline = 'MATCH WON!';
  else headline = won ? 'AMBER WINS THE MATCH' : 'AZURE WINS THE MATCH';
  fitText(ctx, headline, 640, y + 248, 48, w - 60, won ? '#fde68a' : '#bae6fd', 'center', 900, 1);
  const m = game.match;
  if (game.mode !== 'puzzle') {
    text(ctx, `${m.score.amber ?? 0} — ${m.score.azure ?? 0}`, 640, y + 322, 76, '#f8fafc', 'center', 900);
  } else if (game.puzzle) {
    text(ctx, `Solved in ${game.puzzle.attempts || 1} ${(game.puzzle.attempts || 1) === 1 ? 'try' : 'tries'}`,
      640, y + 318, 34, '#a7f3d0', 'center', 900);
  }
  const sub = champion
    ? 'Five rivals beaten. The aurora salutes you.'
    : puzzleSolved ? 'One stone, perfectly placed.'
    : won ? 'The aurora favours the bold skip.'
    : game.opponent ? `${game.opponent.name} read the ice better. Run it back.`
    : 'The Azure skip read the ice better. Run it back.';
  fitText(ctx, sub, 640, y + 386, 20, w - 70, '#cbd5e1', 'center', 600);
  // End-by-end strip.
  const ends = Array.isArray(m.ends) ? m.ends : [];
  if (ends.length && game.mode !== 'puzzle') {
    const cw = Math.min(56, (w - 120) / ends.length);
    const sx = 640 - (cw * ends.length) / 2;
    ends.forEach((row, i) => {
      const cx = sx + i * cw + cw / 2;
      text(ctx, String(i + 1), cx, y + 432, 14, '#64748b', 'center', 800);
      text(ctx, String(row.amber ?? 0), cx, y + 458, 21,
        row.amber > 0 ? TEAMS.amber.light : '#64748b', 'center', 900);
      text(ctx, String(row.azure ?? 0), cx, y + 486, 21,
        row.azure > 0 ? TEAMS.azure.light : '#64748b', 'center', 900);
    });
    text(ctx, 'AMB', sx - 34, y + 458, 13, TEAMS.amber.light, 'right', 900);
    text(ctx, 'AZU', sx - 34, y + 486, 13, TEAMS.azure.light, 'right', 900);
  }
  button(ctx, game, BUTTONS.back, '← MENU', { size: 19 });
  button(ctx, game, BUTTONS.again,
    game.mode === 'tournament' && won && !champion ? 'NEXT RIVAL ▶'
      : game.mode === 'puzzle' ? 'TRY AGAIN' : 'PLAY AGAIN',
    { primary: true, size: 24 });
  if (game.mode === 'puzzle') {
    button(ctx, game, BUTTONS.puzzleNext, 'NEXT PUZZLE ▶', { size: 21 });
  } else {
    button(ctx, game, BUTTONS.replayBtn, '↺ WATCH REPLAY', { size: 21 });
  }
}

function drawHelpOverlay(ctx, game) {
  ctx.fillStyle = 'rgba(3,8,22,0.82)';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  panel(ctx, 270, 84, 740, 632, 'rgba(6,17,38,0.98)', 22, 'rgba(125,211,252,0.4)');
  text(ctx, 'HOW TO PLAY', 640, 136, 40, '#f0f9ff', 'center', 900, 2);
  const lines = [
    ['AIM', 'Move the mouse — the glowing line shows the curl. ←/→ fine-tunes.'],
    ['WEIGHT', 'Mouse wheel or W/S. Guard, Draw, Raise, Take-out, Peel.'],
    ['CURL', 'Q/E or the buttons. Rotation bends the stone late.'],
    ['DELIVER', 'Click DELIVER or press SPACE.'],
    ['SWEEP', 'Hold SPACE (or mouse) while it runs: farther, straighter.'],
    ['SCORING', 'Closest to the button scores; count every stone nearer'],
    ['', 'than the opponent’s best. Hammer goes to the team scored on.'],
    ['FREE GUARDS', 'First four stones: opponent guards cannot be removed.'],
    ['HOG LINE', 'A stone stopping short of the hog line is taken off.'],
    ['MODES', 'Tournament vs 5 AI rivals · 12 puzzles · 2P hotseat · daily seed.'],
    ['KEYS', 'F fast-forward · M mute · P pause · R new match · H help'],
  ];
  lines.forEach(([k, v], i) => {
    text(ctx, k, 330, 196 + i * 44, 17, '#facc15', 'left', 900, 0.5);
    fitText(ctx, v, 508, 196 + i * 44, 17.5, 470, '#e2e8f0', 'left', 600);
  });
  text(ctx, 'Click anywhere to close', 640, 684, 16, '#94a3b8', 'center', 600);
}

// ---------------------------------------------------------------------
// In-play scene assembly: ice, actors, HUD.
// ---------------------------------------------------------------------
function drawPlayScene(ctx, game, now) {
  const cam = resolveCamera(game, now);
  drawPerspectiveSheet(ctx, cam, game, now);
  drawBrushTrail(ctx, cam, game);
  drawSpotlightPool(ctx, cam, game, now);
  drawFloodlightCones(ctx, now);

  const aimTeam = game.currentTeam || game.turnTeam || 'amber';
  const other = aimTeam === 'amber' ? 'azure' : 'amber';
  const inPlay = ['aim', 'sliding', 'ai-thinking', 'replay'].includes(game.phase);

  // Skip standing at the house, pointing the line (opposing team).
  if (inPlay) {
    const skipTeam = game.phase === 'sliding' && game.delivered
      ? (game.delivered.team === 'amber' ? 'azure' : 'amber') : other;
    drawWorldCurler(ctx, cam, SHEET.teeX + 2.05, 1.05, skipTeam, 'skip', now, { flip: -1 });
    // A teammate watches from the far boards.
    drawWorldCurler(ctx, cam, SHEET.teeX - 1.4, -2.0, skipTeam, 'stand', now, { flip: 1 });
  }

  drawAimPrediction(ctx, cam, game, now);

  // Stones, far side first so near stones overlap correctly.
  const countingIds = new Set((game.countingStones || []).map((s) => s && s.id));
  const stones = (game.stones || []).filter((s) => s && !s.removed)
    .slice().sort((a, b) => a.y - b.y);
  for (const s of stones) {
    drawWorldStone(ctx, cam, s, game, now, { counting: countingIds.has(s.id) });
  }

  // People around the delivery.
  if (game.phase === 'aim') {
    drawWorldStone(ctx, cam, { team: aimTeam, x: SHEET.hackX, y: 0, angle: (game.aim.spin || 0) * 0.8, flash: 0 }, game, now);
    drawWorldCurler(ctx, cam, SHEET.hackX - 0.85, 0.30, aimTeam, 'deliver', now);
    drawSweepers(ctx, cam, { x: SHEET.hackX + 1.25, y: 0, team: aimTeam }, game, now, false);
  } else if (game.phase === 'ai-thinking') {
    drawWorldStone(ctx, cam, { team: 'azure', x: SHEET.hackX, y: 0, angle: 0.4, flash: 0 }, game, now);
    drawWorldCurler(ctx, cam, SHEET.hackX - 0.85, 0.30, 'azure', 'deliver', now);
    drawSweepers(ctx, cam, { x: SHEET.hackX + 1.25, y: 0, team: 'azure' }, game, now, false);
  } else if ((game.phase === 'sliding' || game.phase === 'replay')
      && game.delivered && !game.delivered.removed) {
    const s = game.delivered;
    if (s.x < SHEET.hackX + 2.6) {
      drawWorldCurler(ctx, cam, s.x - 0.85, s.y + 0.30, s.team, 'deliver', now);
    }
    drawSweepers(ctx, cam, s, game, now, !!(game.sweep && game.sweep.active));
  }

  drawParticles(ctx, cam, game);
  if (game.celebration && game.phase !== 'match-over') drawConfettiRain(ctx, now);

  // HUD. Suppressed entirely on match-over: the champion card (drawn
  // over this scene) carries score and message, and the MENU / PLAY
  // AGAIN / replay buttons must not land on the score bug or the
  // commentary bar.
  const yOff = game.phase === 'replay' ? 64 : 0;
  if (game.phase !== 'match-over') {
    drawBroadcastScoreBug(ctx, game, yOff);
    drawModePill(ctx, game, yOff);
    if (game.phase !== 'replay') {
      drawStonesLeft(ctx, game);
      drawPuzzleGoalBar(ctx, game);
      drawOpponentCard(ctx, game, now);
      drawCommentaryBar(ctx, game);
      drawShotPanel(ctx, game);
    }
  }
  drawBanner(ctx, game, now);
  // End-of-end / puzzle actions.
  if (game.phase === 'end-over') {
    if (game.mode === 'puzzle') {
      button(ctx, game, BUTTONS.puzzleNext, 'NEXT PUZZLE ▶', { primary: true, size: 22 });
    } else {
      button(ctx, game, BUTTONS.replayBtn, '↺ WATCH REPLAY', { size: 21 });
    }
  }
  drawReplayOverlay(ctx, game, now);
}

// Fill in defaults for every field the renderer reads, so partial or
// legacy game objects render instead of crashing.
function normalizeGame(game) {
  const g = game && typeof game === 'object' ? game : {};
  g.phase = g.phase || 'menu';
  g.mode = g.mode || 'exhibition';
  g.match = g.match || {};
  g.match.score = g.match.score || { amber: 0, azure: 0 };
  g.match.ends = g.match.ends || [];
  g.match.end = g.match.end || 1;
  g.match.endsTotal = g.match.endsTotal || 6;
  g.stones = Array.isArray(g.stones) ? g.stones : [];
  g.thrown = g.thrown || { amber: 0, azure: 0 };
  g.aim = g.aim || { angle: 0, speed: 2.23, spin: 0, prediction: null, projected: '' };
  g.sweep = g.sweep || { active: false, stamina: 1 };
  g.trail = g.trail || [];
  g.particles = g.particles || [];
  g.difficulty = g.difficulty || 'pro';
  g.endsChoice = g.endsChoice || 6;
  g.phaseLabel = g.phaseLabel || '';
  g.tip = g.tip || '';
  g.countingStones = g.countingStones || [];
  g.mouse = g.mouse || { x: -99, y: -99 };
  g.commentary = g.commentary || '';
  return g;
}

export function drawGame(ctx, game, now = 0) {
  const g = normalizeGame(game);
  if (!skyLayer) skyLayer = buildSkyLayer();
  if (!standsLayer) standsLayer = buildStandsLayer();
  if (skyLayer) ctx.drawImage(skyLayer, 0, 0);
  else { ctx.fillStyle = '#050b1d'; ctx.fillRect(0, 0, VIEW.w, VIEW.h); }
  drawAuroraSky(ctx, now);
  if (standsLayer) ctx.drawImage(standsLayer, 0, 0);

  if (g.phase === 'menu') {
    drawMenuPoster(ctx, g, now);
  } else if (g.phase === 'tournament') {
    drawTournamentLadder(ctx, g, now);
  } else if (g.phase === 'puzzles') {
    drawPuzzleGrid(ctx, g, now);
  } else {
    drawPlayScene(ctx, g, now);
    if (g.phase === 'match-over') drawVictoryCelebration(ctx, g, now);
  }

  // Mute / help chrome on every screen.
  const muted = g.audio ? !!g.audio.muted : !!g.muted;
  button(ctx, g, BUTTONS.mute, muted ? '✕' : '♪', { active: !muted, size: 24 });
  button(ctx, g, BUTTONS.help, '?', { size: 24 });
  if (g.helpOpen) drawHelpOverlay(ctx, g);
  if (g.paused && g.phase !== 'menu') {
    ctx.fillStyle = 'rgba(3,8,22,0.55)';
    ctx.fillRect(0, 0, VIEW.w, VIEW.h);
    text(ctx, 'PAUSED — P to resume', 640, 400, 40, '#f0f9ff', 'center', 900, 2);
  }
}
