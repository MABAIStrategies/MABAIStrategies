// Synthesised sound: wood, stone and metal clicks, soft bells for marks, and a quiet ambient bed.
const SCALE = [0, 2, 4, 7, 9];

export class Sound {
  effects = true;
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private echo!: DelayNode;
  private bed!: GainNode;
  private noise!: AudioBuffer;
  private music = true;
  private timer = 0;

  /** Browsers only allow audio after a tap or key press. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    const limiter = c.createDynamicsCompressor();
    limiter.connect(c.destination);
    this.out = c.createGain(); this.out.gain.value = 0.8; this.out.connect(limiter);
    this.bed = c.createGain(); this.bed.gain.value = this.music ? 1 : 0; this.bed.connect(limiter);
    this.echo = c.createDelay(1); this.echo.delayTime.value = 0.31;
    const feedback = c.createGain(); feedback.gain.value = 0.35;
    const damp = c.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 1800;
    this.echo.connect(damp); damp.connect(feedback); feedback.connect(this.echo);
    const wet = c.createGain(); wet.gain.value = 0.3; damp.connect(wet); wet.connect(limiter);
    this.noise = c.createBuffer(1, c.sampleRate * 0.3, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.ambient();
  }

  setMusic(on: boolean) {
    this.music = on;
    if (this.ctx) this.bed.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.3);
  }

  private hz(step: number) { return 220 * 2 ** ((SCALE[((step % 5) + 5) % 5] + 12 * Math.floor(step / 5)) / 12); }

  private bell(freq: number, gain: number, length: number, when = 0, to: AudioNode = this.out) {
    const c = this.ctx!, t = c.currentTime + when;
    for (const [mult, level] of [[1, 1], [2.76, 0.22], [5.4, 0.08]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = freq * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain * level, t + 0.006);
      g.gain.exponentialRampToValueAtTime(1e-4, t + length / mult ** 0.6);
      o.connect(g); g.connect(to); g.connect(this.echo);
      o.start(t); o.stop(t + length + 0.05);
    }
  }

  private knock(freq: number, gain: number, length: number, when = 0, q = 3) {
    const c = this.ctx!, t = c.currentTime + when;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(1e-4, t + length);
    s.connect(f); f.connect(g); g.connect(this.out);
    s.start(t, Math.random() * 0.1, length + 0.02);
  }

  private get on() { return this.effects && this.ctx !== null; }

  key() { if (this.on) this.knock(2600 + Math.random() * 500, 0.35, 0.035); }
  erase() { if (this.on) this.knock(1500, 0.3, 0.04); }
  tap() { if (this.on) this.knock(3200, 0.2, 0.03); }
  slide() { if (this.on) { this.knock(700, 0.3, 0.16, 0, 0.8); } }
  detent() { if (this.on) { this.knock(420, 1.2, 0.07, 0, 2); this.knock(2100, 0.5, 0.03, 0.005); } }
  refuse() { if (this.on) { this.knock(180, 1.4, 0.1, 0, 2); this.knock(240, 1, 0.09, 0.11, 2); } }
  mark(mark: number, i: number) {
    if (!this.on) return;
    this.knock(1700, 0.3, 0.04);
    if (mark === 2) this.bell(this.hz(5 + i), 0.13, 0.7);
    else if (mark === 1) this.bell(this.hz(2 + i), 0.07, 0.45);
  }
  solve() { if (this.on) [5, 7, 9, 12].forEach((n, i) => this.bell(this.hz(n), 0.13, 1.1, i * 0.08)); }
  win() { if (this.on) [5, 7, 8, 10, 12, 15].forEach((n, i) => this.bell(this.hz(n), 0.13, 1.6, i * 0.11)); }
  lose() { if (this.on) [4, 2, 0].forEach((n, i) => this.bell(this.hz(n), 0.1, 1, i * 0.2)); }
  star(i: number) { if (this.on) this.bell(this.hz(8 + i * 2), 0.14, 0.9); }

  private ambient() {
    const c = this.ctx!;
    const pad = c.createGain(); pad.gain.value = 0.022; pad.connect(this.bed);
    const low = c.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 500; low.connect(pad);
    for (const f of [110, 165.4, 220.6]) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.connect(low); o.start(); }
    const play = () => {
      if (this.music && !document.hidden) this.bell(this.hz(Math.floor(Math.random() * 9)), 0.02 + Math.random() * 0.02, 2.6, 0, this.bed);
      this.timer = window.setTimeout(play, 1800 + Math.random() * 3800);
    };
    clearTimeout(this.timer);
    play();
  }
}
