// Device capability tiers and live resolution scaling, so every device gets the
// sharpest image it can hold at a steady frame rate.
import type * as THREE from 'three';

export type Tier = 'low' | 'medium' | 'high' | 'ultra';

export interface TierConfig {
  tier: Tier;
  maxPixelRatio: number;  // ceiling for dynamic resolution
  minPixelRatio: number;  // floor before effects get dropped
  shadowMap: number;
  msaa: number;           // samples on the post-processing target (WebGL2 only)
  faceScale: number;      // tile texture resolution multiplier (1 = 240×320)
  engraving: boolean;     // bump-mapped glyphs
  bloom: boolean;
  physical: boolean;      // clearcoat materials
  particles: number;      // particle count multiplier
  terrainSegments: number;
}

const CONFIGS: Record<Tier, Omit<TierConfig, 'tier'>> = {
  low: { maxPixelRatio: 1.25, minPixelRatio: 0.75, shadowMap: 1024, msaa: 2, faceScale: 1, engraving: false, bloom: false, physical: false, particles: 0.4, terrainSegments: 90 },
  medium: { maxPixelRatio: 2, minPixelRatio: 1, shadowMap: 2048, msaa: 4, faceScale: 1.6, engraving: true, bloom: true, physical: true, particles: 0.7, terrainSegments: 130 },
  high: { maxPixelRatio: 2.5, minPixelRatio: 1.25, shadowMap: 2048, msaa: 4, faceScale: 1.6, engraving: true, bloom: true, physical: true, particles: 1, terrainSegments: 170 },
  ultra: { maxPixelRatio: 2, minPixelRatio: 1, shadowMap: 4096, msaa: 4, faceScale: 2.2, engraving: true, bloom: true, physical: true, particles: 1, terrainSegments: 200 },
};

export function tierConfig(t: Tier): TierConfig { return { tier: t, ...CONFIGS[t] }; }

/** Best guess at what this device can sustain, from GPU name, cores, memory and screen. */
export function detectTier(renderer: THREE.WebGLRenderer): Tier {
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch { /* some browsers hide the GPU name */ }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory || 4;
  const mobile = window.matchMedia('(pointer: coarse)').matches;
  const webgl2 = renderer.capabilities.isWebGL2;
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu) || !webgl2) return 'low';
  if (mobile) {
    if (/apple gpu|apple a1[4-9]|apple m\d/i.test(gpu)) return 'high';
    if (/adreno \(tm\) (6[5-9]\d|7\d\d|8\d\d)|mali-g7[1-9]|mali-g[6-9]1\d|immortalis|xclipse/i.test(gpu)) return 'high';
    if (mem <= 2 || cores <= 4) return 'low';
    return 'medium';
  }
  if (/rtx|radeon rx [5-9]|radeon pro|apple m[2-9]|geforce gtx 1[6-9]|geforce rtx|arc a\d/i.test(gpu)) return 'ultra';
  if (/intel|uhd|iris/i.test(gpu) && !/arc/i.test(gpu)) return mem >= 8 ? 'medium' : 'low';
  return 'high';
}

/**
 * Watches frame times and nudges the render resolution to hold ~60 fps:
 * drops fast when frames are slow, climbs back slowly when there is headroom.
 */
export class ResolutionGovernor {
  private samples: number[] = [];
  private acc = 0;
  private goodSeconds = 0;
  private hold = 2; // seconds to ignore after a scene change
  ratio: number;
  struggling = false;

  constructor(private cfg: TierConfig, private apply: (ratio: number) => void) {
    this.ratio = Math.min(cfg.maxPixelRatio, window.devicePixelRatio || 1);
  }

  pause(seconds = 2) { this.hold = Math.max(this.hold, seconds); this.samples = []; }

  setConfig(cfg: TierConfig) {
    this.cfg = cfg;
    this.ratio = Math.min(cfg.maxPixelRatio, window.devicePixelRatio || 1);
    this.apply(this.ratio);
  }

  frame(dt: number) {
    if (document.hidden) return;
    if (this.hold > 0) { this.hold -= dt; return; }
    this.samples.push(dt);
    this.acc += dt;
    if (this.acc < 1) return;
    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.samples = []; this.acc = 0;
    const fps = 1 / avg;
    const ceiling = Math.min(this.cfg.maxPixelRatio, window.devicePixelRatio || 1);
    if (fps < 48 && this.ratio > this.cfg.minPixelRatio) {
      this.ratio = Math.max(this.cfg.minPixelRatio, this.ratio - (fps < 35 ? 0.35 : 0.2));
      this.goodSeconds = 0;
      this.apply(this.ratio);
      this.hold = 0.5;
    } else if (fps < 40) {
      this.struggling = true; // already at the floor: caller may drop effects
    } else if (fps > 57) {
      this.goodSeconds++;
      if (this.goodSeconds >= 4 && this.ratio < ceiling) {
        this.ratio = Math.min(ceiling, this.ratio + 0.125);
        this.goodSeconds = 0;
        this.apply(this.ratio);
        this.hold = 0.5;
      }
    } else this.goodSeconds = 0;
  }
}
