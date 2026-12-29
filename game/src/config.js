// Aurora Sheet — shared geometry and tuning for the whole game.
// World units are metres on a stylised sheet: x runs hack -> house,
// y runs across the sheet with 0 on the centre line.
export const SHEET = {
  length: 22,          // drawn sheet, x in [-0.4, 21.6]
  halfWidth: 2.375,    // 4.75 m sheet
  hackX: 1.1,          // delivery point
  hogX: 11.8,          // far hog line
  teeX: 18.2,          // centre of the house (the button)
  backX: 20.05,        // back line
  houseRadii: [1.83, 1.22, 0.61, 0.15], // 12ft, 8ft, 4ft, button
  stoneRadius: 0.24,   // slightly chunky so stones read at a glance
};

export const TEAMS = {
  amber: { id: 'amber', name: 'AMBER', short: 'AMB', main: '#f59e0b', deep: '#b45309', light: '#fde68a', handle: '#92400e' },
  azure: { id: 'azure', name: 'AZURE', short: 'AZU', main: '#38bdf8', deep: '#0369a1', light: '#bae6fd', handle: '#075985' },
};
export const otherTeam = (id) => (id === 'amber' ? 'azure' : 'amber');

export const PHYSICS = {
  friction: 0.145,       // m/s^2, pebbled ice deceleration
  sweptFriction: 0.108,  // sweeping warms the ice and carries the stone
  curl: 0.027,           // lateral acceleration scale from rotation
  restitution: 0.92,     // granite-on-granite is lively
  tangentialKeep: 0.86,  // friction between stones on impact
  spinTransfer: 0.35,    // a struck stone picks up some rotation
  stopSpeed: 0.012,      // below this a stone is at rest
};

// Named weights a curler actually calls, as release speeds in m/s.
export const WEIGHTS = [
  { name: 'Guard', speed: 1.98, hint: 'stops in front of the house' },
  { name: 'Draw', speed: 2.23, hint: 'comes to rest in the house' },
  { name: 'Raise', speed: 2.48, hint: 'nudges a stone forward' },
  { name: 'Take-out', speed: 3.05, hint: 'removes a stone and stays' },
  { name: 'Peel', speed: 3.85, hint: 'clears guards, shooter rolls out' },
];
export const MIN_SPEED = 1.55;
export const MAX_SPEED = 4.4;

export const DIFFICULTY = {
  club:  { label: 'Club',  aimError: 0.030, speedError: 0.055, spinError: 0.25, candidates: 90 },
  pro:   { label: 'Pro',   aimError: 0.016, speedError: 0.030, spinError: 0.14, candidates: 160 },
  world: { label: 'World', aimError: 0.008, speedError: 0.016, spinError: 0.07, candidates: 260 },
};

export const STONES_PER_END = 8;
export const FREE_GUARD_STONES = 4; // first four stones: guards are protected
