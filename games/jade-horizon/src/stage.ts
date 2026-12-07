// Renderer, post-processing, camera motion and the tween system.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { BIOMES, Biome } from './biomes';
import { World } from './world';
import { detectTier, tierConfig, Tier, TierConfig, ResolutionGovernor } from './device';

export const ease = {
  linear: (t: number) => t,
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  /** Minimum-jerk profile: how a human hand moves an object from rest to rest. */
  minJerk: (t: number) => t * t * t * (10 - 15 * t + 6 * t * t),
  outBack: (t: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  inBack: (t: number) => { const c1 = 1.70158, c3 = c1 + 1; return c3 * t * t * t - c1 * t * t; },
};

interface Tween { t: number; dur: number; delay: number; fn: (k: number) => void; ease: (t: number) => number; done: () => void; tag?: string; cancelled?: boolean }

export class Tweens {
  private list: Tween[] = [];
  add(dur: number, fn: (k: number) => void, opts: { ease?: (t: number) => number; delay?: number; tag?: string } = {}): Promise<void> {
    return new Promise(res => {
      this.list.push({ t: 0, dur: Math.max(0.0001, dur), delay: opts.delay ?? 0, fn, ease: opts.ease ?? ease.outCubic, done: res, tag: opts.tag });
    });
  }
  cancel(tag: string) {
    for (const tw of this.list) if (tw.tag === tag) { tw.cancelled = true; tw.done(); }
    this.list = this.list.filter(t => !t.cancelled);
  }
  update(dt: number) {
    const finished: Tween[] = [];
    for (const tw of this.list) {
      if (tw.delay > 0) { tw.delay -= dt; if (tw.delay > 0) continue; }
      tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur);
      tw.fn(tw.ease(k));
      if (k >= 1) finished.push(tw);
    }
    if (finished.length) {
      this.list = this.list.filter(t => !finished.includes(t));
      finished.forEach(t => t.done());
    }
  }
}

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, saturation: { value: 1 }, vignette: { value: 0.28 }, flash: { value: new THREE.Vector4(0, 0, 0, 0) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float saturation; uniform float vignette; uniform vec4 flash; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); float l = dot(c.rgb, vec3(0.299,0.587,0.114));
    c.rgb = mix(vec3(l) * vec3(0.96, 0.97, 1.02), c.rgb, saturation);
    float d = distance(vUv, vec2(0.5)); c.rgb *= 1.0 - vignette * smoothstep(0.4, 0.9, d);
    c.rgb = mix(c.rgb, flash.rgb, flash.a);
    gl_FragColor = c; }`,
};

/** 'auto' picks a tier for this device and adapts resolution live. */
export type Quality = 'auto' | 'high' | 'low';

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  tweens = new Tweens();
  world: World | null = null;
  biome: Biome = BIOMES[0];
  boardRoot = new THREE.Group();
  cfg: TierConfig;
  detectedTier: Tier;
  governor: ResolutionGovernor;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private clock = new THREE.Clock();
  private cinematic = true;
  private cineAngle = 0;
  private shake = 0;
  private lastW = 0; private lastH = 0;
  /** Half-extents the orbit target may pan within while playing. */
  panBounds: { x: number; z: number } | null = null;
  quality: Quality;
  onFrame: ((dt: number) => void)[] = [];
  saturation = 1;

  constructor(private canvas: HTMLCanvasElement, quality: Quality) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.detectedTier = detectTier(this.renderer);
    this.cfg = tierConfig(this.tierFor(quality));
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1200);
    this.camera.position.set(0, 40, 60);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.rotateSpeed = 0.45;
    this.controls.zoomSpeed = 0.7;
    this.controls.panSpeed = 0.6;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 70;
    this.controls.enabled = false;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    // One finger belongs to the tiles (tap / press-and-hold). Two fingers pinch-zoom and pan.
    this.controls.touches = { ONE: undefined as unknown as THREE.TOUCH, TWO: THREE.TOUCH.DOLLY_PAN };
    this.scene.add(this.boardRoot);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: this.cfg.msaa });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.5, 0.85);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

    this.governor = new ResolutionGovernor(this.cfg, r => this.applyPixelRatio(r));
    this.applyTier();
    // Viewport changes in in-app browsers don't always fire 'resize': watch every source.
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    if ('ResizeObserver' in window) new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private tierFor(q: Quality): Tier {
    if (q === 'low') return 'low';
    if (q === 'high') return this.detectedTier === 'ultra' ? 'ultra' : 'high';
    return this.detectedTier;
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.cfg = tierConfig(this.tierFor(q));
    this.applyTier();
    this.governor.setConfig(this.cfg);
  }

  private applyTier() {
    const c = this.cfg;
    this.renderer.shadowMap.enabled = true;
    this.bloom.enabled = c.bloom;
    this.applyPixelRatio(Math.min(c.maxPixelRatio, window.devicePixelRatio || 1));
  }

  /** Keeps renderer and post-processing at the same pixel ratio (they drift apart otherwise). */
  private applyPixelRatio(r: number) {
    this.renderer.setPixelRatio(r);
    this.composer.setPixelRatio(r);
    this.lastW = 0; // force a size refresh
    this.resize();
  }

  get pixelRatio() { return this.renderer.getPixelRatio(); }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    if (w === this.lastW && h === this.lastH) return;
    this.lastW = w; this.lastH = h;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.setSize(w / 2, h / 2);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 55 : 42;
    this.camera.updateProjectionMatrix();
  }

  setBiome(id: number, force = false) {
    if (!force && this.world && this.biome.id === id) return;
    this.biome = BIOMES[id];
    if (this.world) { this.scene.remove(this.world.group); this.world.dispose(); }
    this.world = new World(this.biome, this.cfg);
    this.scene.add(this.world.group);
    this.scene.fog = new THREE.FogExp2(this.biome.fog, this.biome.fogDensity);
    this.scene.background = new THREE.Color(this.biome.skyHorizon);
    this.renderer.toneMappingExposure = this.biome.night ? 1.2 : 1.0;
    this.bloom.strength = this.biome.night ? 0.6 : 0.28;
    this.buildEnvironment();
    this.governor.pause(2.5);
    document.documentElement.style.setProperty('--accent', this.biome.accent);
    document.documentElement.style.setProperty('--accent2', this.biome.accent2);
  }

  /** Image-based lighting from the realm's own sky, so glazed tiles reflect where they are. */
  private buildEnvironment() {
    if (!this.world) return;
    const envScene = new THREE.Scene();
    envScene.add(this.world.skyMesh.clone());
    const sunGlow = new THREE.Mesh(new THREE.SphereGeometry(30, 16, 8), new THREE.MeshBasicMaterial({ color: this.biome.sun }));
    sunGlow.position.copy(new THREE.Vector3(...this.biome.sunDir).normalize().multiplyScalar(300));
    envScene.add(sunGlow);
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0.02);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = this.biome.night ? 0.35 : 0.55;
    sunGlow.geometry.dispose(); (sunGlow.material as THREE.Material).dispose();
  }

  /** Tight shadow frustum around the board: crisp contact shadows under each tile. */
  fitShadow(radius: number) {
    const sun = this.world?.sun;
    if (!sun) return;
    const s = sun.shadow;
    const r = Math.max(6, radius + 2);
    s.camera.left = -r; s.camera.right = r; s.camera.top = r; s.camera.bottom = -r;
    s.camera.updateProjectionMatrix();
    s.mapSize.set(this.cfg.shadowMap, this.cfg.shadowMap);
    s.map?.dispose(); s.map = null as unknown as THREE.WebGLRenderTarget;
    s.radius = 3;
  }

  setCinematic(on: boolean) {
    this.cinematic = on;
    this.controls.enabled = !on;
    if (on) { this.cineAngle = Math.atan2(this.camera.position.z, this.camera.position.x); this.panBounds = null; this.freeOrbit(); }
  }

  /** Limits orbiting while playing so the board can't be lost from view. */
  boardOrbit(target: THREE.Vector3, distance: number) {
    const az = Math.atan2(this.camera.position.x - target.x, this.camera.position.z - target.z);
    this.controls.minAzimuthAngle = az - 0.7;
    this.controls.maxAzimuthAngle = az + 0.7;
    this.controls.minPolarAngle = 0.25;
    this.controls.maxPolarAngle = 1.2;
    this.controls.minDistance = Math.max(4, distance * 0.35);
    this.controls.maxDistance = distance * 1.6;
  }

  private freeOrbit() {
    this.controls.minAzimuthAngle = -Infinity;
    this.controls.maxAzimuthAngle = Infinity;
  }

  /** Smooth camera flight to a position/target. */
  flyTo(pos: THREE.Vector3, target: THREE.Vector3, dur = 1.6): Promise<void> {
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone();
    const mid = p0.clone().lerp(pos, 0.5); mid.y += Math.max(2, p0.distanceTo(pos) * 0.12);
    return this.tweens.add(dur, k => {
      const a = p0.clone().lerp(mid, k), b = mid.clone().lerp(pos, k);
      this.camera.position.copy(a.lerp(b, k));
      this.controls.target.copy(t0.clone().lerp(target, k));
      this.camera.lookAt(this.controls.target);
    }, { ease: ease.minJerk, tag: 'camera' });
  }

  doShake(amount: number) { this.shake = Math.max(this.shake, amount); }

  flash(color: string, strength = 0.6, dur = 0.5) {
    const c = new THREE.Color(color);
    const u = this.grade.uniforms.flash.value as THREE.Vector4;
    return this.tweens.add(dur, k => u.set(c.r, c.g, c.b, strength * (1 - k)), { ease: ease.outCubic });
  }

  private clampPan() {
    if (!this.panBounds) return;
    const t = this.controls.target;
    const cx = THREE.MathUtils.clamp(t.x, -this.panBounds.x, this.panBounds.x);
    const cz = THREE.MathUtils.clamp(t.z, -this.panBounds.z, this.panBounds.z);
    const dx = cx - t.x, dz = cz - t.z;
    if (dx || dz) { t.x += dx; t.z += dz; this.camera.position.x += dx; this.camera.position.z += dz; }
  }

  private frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    // Cheap guard: if the canvas changed size without any event, catch it here.
    if (this.canvas.clientWidth !== this.lastW || this.canvas.clientHeight !== this.lastH) this.resize();
    this.tweens.update(dt);
    if (this.cinematic) {
      this.cineAngle += dt * 0.06;
      const r = 46, y = 20 + Math.sin(this.cineAngle * 1.7) * 4;
      const target = new THREE.Vector3(Math.cos(this.cineAngle) * r, y, Math.sin(this.cineAngle) * r);
      this.camera.position.lerp(target, Math.min(1, dt * 0.8));
      this.controls.target.lerp(new THREE.Vector3(0, 3, 0), Math.min(1, dt * 2));
      this.camera.lookAt(this.controls.target);
    } else if (this.controls.enabled) {
      this.controls.update();
      this.clampPan();
    }
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.5);
    }
    this.world?.update(dt);
    for (const f of this.onFrame) f(dt);
    (this.grade.uniforms.saturation as { value: number }).value += (this.saturation - this.grade.uniforms.saturation.value) * Math.min(1, dt * 2.5);
    this.composer.render(dt);
    if (this.quality === 'auto') {
      this.governor.frame(dt);
      if (this.governor.struggling && this.bloom.enabled) { this.bloom.enabled = false; this.governor.struggling = false; }
    }
  }
}
