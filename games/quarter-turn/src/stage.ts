// Camera, room and frame loop. The room is a path-traced photograph taken from this exact
// camera, so the only live geometry is the cube. Framing is done by cropping the camera's view,
// which keeps cube and photograph in perspective at any screen shape.
import * as THREE from 'three';
import { buildAtlas } from './atlas';
import { Cube, FACE } from './cube';
import { chooseTier, Quality, ResolutionGovernor, Tier } from './device';
import { Theme, themeAssets } from './themes';
import { Tweens } from './tween';

// Must match CAM in art/scenes.py.
const CAM = { pos: new THREE.Vector3(0, 1.85, 5.8), look: new THREE.Vector3(0, 0.95, 0), fov: 38, aspect: 1.3 };
const VIEW_UNITS = 2 * CAM.pos.distanceTo(CAM.look) * Math.tan(THREE.MathUtils.degToRad(CAM.fov / 2));
const REST_PITCH = 0.13;

interface Room { plate: THREE.Texture; env: THREE.Texture; skin: THREE.Texture }

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('Could not decode a scene image'));
  img.src = src;
});

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(CAM.fov, CAM.aspect, 0.5, 40);
  readonly tweens = new Tweens();
  cube: Cube | null = null;
  theme: Theme | null = null;
  onFrame: ((dt: number) => void) | null = null;
  reducedMotion = false;
  /** Free-running spin for the title screen, in radians per second. */
  idleSpin = 0;

  private scene = new THREE.Scene();
  private rooms = new Map<string, Promise<Room>>();
  private pmrem: THREE.PMREMGenerator;
  private atlas: THREE.Texture | null = null;
  private tier: Tier;
  private governor: ResolutionGovernor;
  private backdrop: THREE.ShaderMaterial;
  private hole = { x: 0, y: 0, w: 1, h: 1 };
  private frame = { x: 0, y: 0, px: 0 };
  private width = 0;
  private height = 0;
  private yaw = 0;
  private pitch = REST_PITCH;
  private yawGoal = 0;
  private pitchGoal = REST_PITCH;
  private clock = new THREE.Clock();
  private time = 0;
  private loadToken = 0;

  constructor(private canvas: HTMLCanvasElement, quality: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.tier = chooseTier(this.renderer, quality);
    this.governor = new ResolutionGovernor(this.tier, r => { this.renderer.setPixelRatio(r); });
    this.renderer.setPixelRatio(this.governor.ratio);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.camera.position.copy(CAM.pos);
    this.camera.lookAt(CAM.look);

    this.backdrop = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { uFrom: { value: null }, uTo: { value: null }, uMix: { value: 1 }, uCrop: { value: new THREE.Vector4(0, 0, 1, 1) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D uFrom; uniform sampler2D uTo; uniform float uMix; uniform vec4 uCrop; varying vec2 vUv;
        void main() {
          vec2 p = uCrop.xy + vUv * uCrop.zw;
          vec3 c = mix(texture2D(uFrom, p).rgb, texture2D(uTo, p).rgb, uMix);
          float edge = smoothstep(0.35, 0.95, distance(vUv, vec2(0.5, 0.55)));
          gl_FragColor = vec4(c * (1.0 - 0.45 * edge), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.backdrop);
    quad.frustumCulled = false; quad.renderOrder = -1;
    this.scene.add(quad);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  setQuality(q: Quality) {
    this.tier = chooseTier(this.renderer, q);
    this.governor.setTier(this.tier);
  }

  private room(theme: Theme): Promise<Room> {
    let room = this.rooms.get(theme.id);
    if (!room) {
      room = this.loadRoom(theme);
      this.rooms.set(theme.id, room);
      room.catch(() => this.rooms.delete(theme.id));
    }
    return room;
  }

  private async loadRoom(theme: Theme): Promise<Room> {
    const src = themeAssets(theme.id);
    const [plateImg, envImg, skinImg] = await Promise.all([loadImage(src.plate), loadImage(src.env), loadImage(src.skin)]);
    const plate = new THREE.Texture(plateImg);
    plate.colorSpace = THREE.SRGBColorSpace;
    plate.wrapS = plate.wrapT = THREE.MirroredRepeatWrapping;
    plate.generateMipmaps = false; plate.minFilter = THREE.LinearFilter;
    plate.needsUpdate = true;
    const skin = new THREE.Texture(skinImg);
    skin.wrapS = skin.wrapT = THREE.RepeatWrapping;
    skin.anisotropy = 4;
    skin.needsUpdate = true;
    return { plate, env: this.decodeEnvironment(envImg), skin };
  }

  /** The probe stores sqrt(light / 16) in 8 bits and faces -z; three.js expects +x at the centre. */
  private decodeEnvironment(img: HTMLImageElement): THREE.Texture {
    const { width: w, height: h } = img;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const src = g.getImageData(0, 0, w, h).data, out = new Uint16Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const from = (y * w + (x + w / 4) % w) * 4, to = ((h - 1 - y) * w + x) * 4;
      for (let k = 0; k < 3; k++) out[to + k] = THREE.DataUtils.toHalfFloat((src[from + k] / 255) ** 2 * 16);
      out[to + 3] = THREE.DataUtils.toHalfFloat(1);
    }
    const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const env = this.pmrem.fromEquirectangular(tex).texture;
    tex.dispose();
    return env;
  }

  /** Puts a new cube in its room. Resolves false if another call replaced it while loading. */
  async show(theme: Theme, size: number): Promise<boolean> {
    const token = ++this.loadToken;
    const room = await this.room(theme);
    if (token !== this.loadToken) return false;
    this.atlas ??= buildAtlas(this.tier.atlas, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    if (this.theme?.id !== theme.id) {
      const u = this.backdrop.uniforms;
      u.uFrom.value = u.uTo.value ?? room.plate;
      u.uTo.value = room.plate;
      u.uMix.value = 0;
      void this.tweens.run(0.6, k => { u.uMix.value = k; });
      this.scene.environment = room.env;
      this.theme = theme;
    }
    this.cube?.dispose();
    this.cube = new Cube(size, theme, this.tier, this.atlas, room.skin, this.tweens);
    this.cube.group.position.copy(CAM.look);
    this.scene.add(this.cube.group);
    this.governor.pause();
    return true;
  }

  /** The part of the screen that is free for the cube, in CSS pixels. */
  setHole(rect: { left: number; top: number; width: number; height: number }) {
    this.hole = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w: rect.width, h: rect.height };
  }

  /** Turns the cube so a side faces the player, leaning to show its right-hand neighbour. */
  faceSide(side: number, snap = false) {
    const goal = -side * Math.PI / 2 - this.lean();
    this.yawGoal = this.yaw + wrapAngle(goal - this.yaw);
    this.pitchGoal = REST_PITCH;
    if (snap) { this.yaw = this.yawGoal; this.pitch = this.pitchGoal; }
  }

  faceTop() {
    this.yawGoal = this.yaw + wrapAngle(-0.12 - this.yaw);
    this.pitchGoal = 1.12;
  }

  private lean() { return this.width < 520 ? 0.36 : 0.44; }

  /** Spins the whole cube by hand. */
  nudge(dyaw: number, dpitch = 0) {
    this.yaw += dyaw; this.yawGoal = this.yaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dpitch, -1.3, 1.4); this.pitchGoal = this.pitch;
  }

  /** The side now closest to facing the player. */
  nearestSide(): number { return ((Math.round(-(this.yaw + this.lean()) / (Math.PI / 2)) % 4) + 4) % 4; }

  pick(clientX: number, clientY: number) {
    if (!this.cube) return null;
    const ndc = new THREE.Vector2((clientX / this.width) * 2 - 1, 1 - (clientY / this.height) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    return this.cube.pick(ray.ray);
  }

  /** Screen position of a world point, in CSS pixels. */
  project(p: THREE.Vector3): { x: number; y: number } {
    p.project(this.camera);
    return { x: (p.x + 1) / 2 * this.width, y: (1 - p.y) / 2 * this.height };
  }

  /** Width of the cube's front face on screen. */
  get edgePx() { return this.frame.px * 1.1; }

  private layout(dt: number) {
    // Measured every frame: in-app browsers do not reliably fire resize events.
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    const ratio = this.renderer.getPixelRatio();
    if (w !== this.width || h !== this.height || this.canvas.width !== Math.floor(w * ratio)) {
      if (w !== this.width || h !== this.height) this.frame.px = 0;
      this.width = w; this.height = h;
      this.renderer.setSize(w, h, false);
    }
    const px = Math.min(this.hole.w / 1.56, this.hole.h / 1.5);
    const k = this.frame.px === 0 || this.reducedMotion ? 1 : 1 - Math.exp(-dt * 7);
    this.frame.px += (px - this.frame.px) * k;
    this.frame.x += (this.hole.x - this.frame.x) * k;
    this.frame.y += (this.hole.y - this.frame.y) * k;
    const fullH = VIEW_UNITS * this.frame.px, fullW = fullH * CAM.aspect;
    const x = fullW / 2 - this.frame.x, y = fullH / 2 - this.frame.y;
    this.camera.setViewOffset(fullW, fullH, x, y, w, h);
    (this.backdrop.uniforms.uCrop.value as THREE.Vector4).set(x / fullW, 1 - (y + h) / fullH, w / fullW, h / fullH);
  }

  private tick() {
    const raw = this.clock.getDelta(), dt = Math.min(raw, 0.05);
    this.time += dt;
    this.governor.frame(raw);
    this.layout(dt);
    this.tweens.speed = this.reducedMotion ? 0 : 1;
    this.tweens.update(dt);
    if (this.idleSpin && !this.reducedMotion) { this.yaw += this.idleSpin * dt; this.yawGoal = this.yaw; }
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 9);
    this.yaw += (this.yawGoal - this.yaw) * k;
    this.pitch += (this.pitchGoal - this.pitch) * k;
    if (this.cube) {
      const g = this.cube.group;
      g.rotation.set(this.pitch, this.yaw, 0, 'XYZ');
      g.position.y = CAM.look.y + (this.reducedMotion ? 0 : Math.sin(this.time * 1.1) * 0.008);
      this.cube.update();
      g.updateMatrixWorld();
    }
    this.onFrame?.(dt);
    if (this.backdrop.uniforms.uTo.value) this.renderer.render(this.scene, this.camera);
  }
}

export { FACE };
