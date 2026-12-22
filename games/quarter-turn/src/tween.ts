export const ease = {
  linear: (t: number) => t,
  out: (t: number) => 1 - (1 - t) ** 3,
  inOut: (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2),
  /** Minimum jerk: how a hand moves something from rest to rest. */
  hand: (t: number) => t ** 3 * (10 - 15 * t + 6 * t * t),
  /** Settles with a small overshoot, like a layer clicking into its detent. */
  detent: (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2,
};

interface Tween { t: number; dur: number; delay: number; step: (k: number) => void; ease: (t: number) => number; done: () => void }

export class Tweens {
  private list: Tween[] = [];
  /** 0 makes every animation instant, for reduced motion. */
  speed = 1;

  run(dur: number, step: (k: number) => void, curve = ease.out, delay = 0): Promise<void> {
    return new Promise(done => this.list.push({ t: 0, dur: Math.max(dur, 1e-4), delay, step, ease: curve, done }));
  }

  wait(seconds: number) { return this.run(seconds, () => undefined, ease.linear); }

  update(dt: number) {
    if (!this.list.length) return;
    const active = this.list;
    this.list = [];
    for (const tw of active) {
      let step = this.speed === 0 ? Infinity : dt * this.speed;
      if (tw.delay > 0) {
        const used = Math.min(tw.delay, step);
        tw.delay -= used; step -= used;
        if (tw.delay > 0) { this.list.push(tw); continue; }
      }
      tw.t += step;
      const k = Math.min(1, tw.t / tw.dur);
      tw.step(tw.ease(k));
      if (k < 1) this.list.push(tw); else tw.done();
    }
  }
}
