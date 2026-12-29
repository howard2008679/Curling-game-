// All sound is synthesised with WebAudio — no audio files ship.
// Stone rumble follows the delivered stone, granite clacks on impact,
// brooms swish while sweeping, and the crowd answers a score.
export class ArenaAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.rumbleGain = null;
    this.sweepGain = null;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);
    this.rumbleGain = this.noiseLoop(220, 'lowpass', 0);
    this.sweepGain = this.noiseLoop(2600, 'bandpass', 0);
  }

  noiseLoop(freq, type, gain) {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { // pinkish noise
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer; src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type; filter.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start();
    return g;
  }

  setRumble(speed) {
    if (!this.ctx || !this.rumbleGain) return;
    const target = this.muted ? 0 : Math.min(0.34, speed * 0.11);
    this.rumbleGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  setSweeping(on) {
    if (!this.ctx || !this.sweepGain) return;
    const target = on && !this.muted ? 0.10 + Math.random() * 0.05 : 0;
    this.sweepGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
  }

  clack(strength) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [freq, amp, decay] of [[2100, 0.5, 0.05], [3400, 0.28, 0.03], [900, 0.22, 0.09]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine'; osc.frequency.value = freq * (0.94 + Math.random() * 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(amp * strength, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      osc.connect(g).connect(this.master);
      osc.start(t); osc.stop(t + decay + 0.02);
    }
  }

  tone(freq, at, dur, amp = 0.16, type = 'triangle') {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    osc.type = type; osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  uiClick() { this.tone(880, 0, 0.09, 0.08, 'sine'); }
  release() { this.tone(196, 0, 0.35, 0.12); this.tone(294, 0.05, 0.3, 0.08); }
  score(points) {
    const base = [523, 659, 784, 1047];
    base.slice(0, 2 + Math.min(2, points)).forEach((f, i) => this.tone(f, i * 0.11, 0.55, 0.16));
    this.cheer();
  }
  concede() { [392, 330, 262].forEach((f, i) => this.tone(f, i * 0.16, 0.5, 0.13)); }
  cheer() {
    if (!this.ctx || this.muted) return;
    const g = this.noiseLoop(1100, 'bandpass', 0);
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.20, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
  }
}
