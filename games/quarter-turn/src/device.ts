// Device tiers and live resolution scaling: the sharpest image each device can hold at 60 fps.
import type * as THREE from 'three';

export type Quality = 'auto' | 'high' | 'low';
export interface Tier { maxRatio: number; minRatio: number; atlas: number; clearcoat: boolean; bevel: number }

const LOW: Tier = { maxRatio: 1.25, minRatio: 0.75, atlas: 1152, clearcoat: false, bevel: 2 };
const MEDIUM: Tier = { maxRatio: 2, minRatio: 1, atlas: 2304, clearcoat: true, bevel: 3 };
const HIGH: Tier = { maxRatio: 3, minRatio: 1.25, atlas: 2304, clearcoat: true, bevel: 4 };

export function chooseTier(renderer: THREE.WebGLRenderer, quality: Quality): Tier {
  if (quality === 'low') return LOW;
  if (quality === 'high') return HIGH;
  let gpu = '';
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  } catch { /* some browsers hide the GPU name */ }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency || 4, mem = nav.deviceMemory || 4;
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return LOW;
  if (/apple|rtx|radeon rx|geforce|adreno \(tm\) (6[5-9]|7|8)\d|mali-g[67]\d|immortalis|xclipse/i.test(gpu)) return HIGH;
  return cores <= 4 && mem <= 3 ? LOW : MEDIUM;
}

/** Lowers render resolution quickly when frames run slow and raises it again gently. */
export class ResolutionGovernor {
  private frames = 0;
  private time = 0;
  private good = 0;
  private hold = 2;
  ratio: number;

  constructor(private tier: Tier, private apply: (ratio: number) => void) {
    this.ratio = this.ceiling();
  }

  private ceiling() { return Math.min(this.tier.maxRatio, window.devicePixelRatio || 1); }

  setTier(tier: Tier) { this.tier = tier; this.ratio = this.ceiling(); this.apply(this.ratio); }

  /** Ignore timing for a moment, for example while textures upload. */
  pause(seconds = 1.5) { this.hold = Math.max(this.hold, seconds); this.frames = this.time = 0; }

  frame(dt: number) {
    if (document.hidden || dt > 0.5) return;
    if (this.hold > 0) { this.hold -= dt; return; }
    this.frames++; this.time += dt;
    if (this.time < 1) return;
    const fps = this.frames / this.time;
    this.frames = this.time = 0;
    if (fps < 50 && this.ratio > this.tier.minRatio) {
      this.good = 0;
      this.set(Math.max(this.tier.minRatio, this.ratio - (fps < 35 ? 0.4 : 0.2)));
    } else if (fps > 57 && ++this.good >= 5 && this.ratio < this.ceiling()) {
      this.good = 0;
      this.set(Math.min(this.ceiling(), this.ratio + 0.15));
    }
  }

  private set(ratio: number) { this.ratio = ratio; this.apply(ratio); this.hold = 0.4; }
}
