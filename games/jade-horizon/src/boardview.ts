// 3D tiles, the table they sit on, and every way they move.
// Scale: 1 world unit = one tile's width ≈ 26 mm, so real gravity is ~377 units/s².
// Hand-driven moves follow a minimum-jerk profile; anything let go falls under gravity.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { TileData, Pos } from './engine';
import type { FaceAtlas } from './faces';
import { Stage, ease } from './stage';
import { DAIS_TOP, DAIS_RADIUS } from './world';

export const TW = 1.0, TD = 1.32, TH = 0.62;
const G = 377;               // gravity in tile-widths per second²
const FELT_Y = DAIS_TOP + 0.003;

interface TileMesh {
  id: number;
  root: THREE.Group;
  body: THREE.Mesh;
  face: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  faceMat: THREE.MeshStandardMaterial;
  base: THREE.Vector3;
  badge?: THREE.Sprite;
  badgeKey?: string;
  lift: number;
  liftTarget: number;
  shownFace: number; // -1 = back
  hidden: boolean;   // not on the board (in flight, in the box, or removed)
  busy: boolean;     // a tween owns the transform
  gold: boolean;
}

interface Debris { m: TileMesh; vel: THREE.Vector3; spin: THREE.Vector3; resting: boolean }

/** Height above rest over time for something dropped from h that bounces with restitution e. */
export function dropProfile(h: number, e = 0.16) {
  const t1 = Math.sqrt((2 * Math.max(h, 0.0001)) / G);
  const v2 = e * G * t1, t2 = (2 * v2) / G;
  const v3 = e * v2, t3 = (2 * v3) / G;
  const at = (t: number) => {
    if (t < t1) return h - 0.5 * G * t * t;
    t -= t1;
    if (t < t2) return v2 * t - 0.5 * G * t * t;
    t -= t2;
    if (t < t3) return v3 * t - 0.5 * G * t * t;
    return 0;
  };
  return { dur: t1 + t2 + t3, impact: t1, at };
}

function bodyGeometry(): THREE.BufferGeometry {
  const g = new RoundedBoxGeometry(TW * 0.95, TH, TD * 0.95, 4, 0.085);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const ivory = new THREE.Color('#f6eedb'), jade = new THREE.Color('#17684b'), seam = new THREE.Color('#cfc2a6');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / TH; // -0.5..0.5: real tiles are a bonded ivory face over a jade back
    if (y < -0.14) c.copy(jade);
    else if (y < -0.1) c.copy(jade).lerp(seam, (y + 0.14) / 0.04);
    else c.copy(seam).lerp(ivory, Math.min(1, (y + 0.1) / 0.18));
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function badgeTexture(kind: 'lock' | 'bomb', n: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2);
  g.fillStyle = kind === 'bomb' ? '#1c1c1c' : '#3a3f4a'; g.fill();
  g.lineWidth = 8; g.strokeStyle = kind === 'bomb' ? '#ff5a2a' : '#c8d0dc'; g.stroke();
  if (kind === 'lock') {
    g.strokeStyle = '#e8edf4'; g.lineWidth = 9;
    g.beginPath(); g.arc(64, 50, 17, Math.PI, 0); g.stroke();
    g.fillStyle = '#e8edf4'; g.fillRect(40, 50, 48, 34);
    g.fillStyle = '#3a3f4a'; g.font = '900 30px Nunito, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(n), 64, 69);
  } else {
    g.fillStyle = n <= 3 ? '#ff4a2a' : '#ffd0a0'; g.font = '900 64px Nunito, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(n), 64, 70);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let sparkTex: THREE.Texture | null = null;
function sparkTexture(): THREE.Texture {
  if (sparkTex) return sparkTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.85)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  sparkTex = new THREE.CanvasTexture(c);
  return sparkTex;
}

/** Woven felt: fine fibre noise over a cloth weave, like a real mahjong mat. */
function feltTexture(color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = color; g.fillRect(0, 0, 256, 256);
  const img = g.getImageData(0, 0, 256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const x = i % 256, y = (i / 256) | 0;
    const weave = ((x >> 1) + (y >> 1)) % 2 ? 6 : -6;
    const n = (Math.random() - 0.5) * 22 + weave;
    img.data[i * 4] += n; img.data[i * 4 + 1] += n; img.data[i * 4 + 2] += n;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function roundedRect(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export class BoardView {
  group = new THREE.Group();
  private meshes = new Map<number, TileMesh>();
  private bodyGeo = bodyGeometry();
  private faceGeo = new THREE.PlaneGeometry(TW * 0.8, TD * 0.82).rotateX(-Math.PI / 2);
  private table = new THREE.Group();
  private boxPos = new THREE.Vector3();
  private boxRot = 0;
  private boxInner = { w: 2.3, d: 1.5, floor: DAIS_TOP + 0.12, rim: DAIS_TOP + 0.95 };
  private boxFill: THREE.Mesh | null = null;
  private boxed: number[] = [];
  private boxCount = 0;
  private debris: Debris[] = [];
  private glow: THREE.Mesh | null = null;
  private glowLife = 0;
  private hintIds: number[] = [];
  private selected = -1;
  private hover = -1;
  private t = 0;
  private sparks: { pts: THREE.Points; vel: Float32Array; life: number }[] = [];
  private raycaster = new THREE.Raycaster();
  center = new THREE.Vector3();
  extent = { w: 10, d: 8, h: 1 };
  dimBlocked = true;
  /** Portrait phones: wide boards are laid out turned 90°, tiles kept upright. */
  transposed = false;
  portraitTurn = true;
  /** Screen-space margins the board must stay clear of (HUD bars), in CSS px. */
  safeInsets: () => { top: number; bottom: number; left: number; right: number } = () => ({ top: 90, bottom: 100, left: 12, right: 12 });
  /** Called when a tile hits something; strength 0..1 (for sound). */
  onImpact: (strength: number) => void = () => undefined;
  private lastImpact = 0;

  constructor(private stage: Stage, private atlas: FaceAtlas) {
    stage.boardRoot.add(this.group, this.table);
    stage.onFrame.push(dt => this.update(dt));
  }

  setAtlas(atlas: FaceAtlas) { this.atlas = atlas; }

  private impact(strength: number) {
    const now = performance.now();
    if (now - this.lastImpact < 28) return; // a hundred tiles landing shouldn't be a hundred sounds
    this.lastImpact = now;
    this.onImpact(Math.max(0, Math.min(1, strength)));
  }

  // ---------------- layout ----------------
  /** Board-plane position before centering. Logical rows/columns swap when transposed. */
  private rawXZ(p: Pos, transposed = this.transposed): [number, number] {
    return transposed ? [-p.y * TW / 2, p.x * TD / 2] : [p.x * TW / 2, p.y * TD / 2];
  }

  worldPos(p: Pos): THREE.Vector3 {
    const [x, z] = this.rawXZ(p);
    return new THREE.Vector3(x, DAIS_TOP + TH / 2 + p.z * TH, z).sub(this.center);
  }

  private bounds(tiles: TileData[], transposed: boolean) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const t of tiles) {
      const [x, z] = this.rawXZ(t.pos, transposed);
      minX = Math.min(minX, x - TW / 2); maxX = Math.max(maxX, x + TW / 2);
      minZ = Math.min(minZ, z - TD / 2); maxZ = Math.max(maxZ, z + TD / 2);
    }
    return { minX, maxX, minZ, maxZ };
  }

  /** Whether this board should be turned for the current screen shape. */
  wantTransposed(tiles: TileData[]): boolean {
    if (!this.portraitTurn || this.stage.camera.aspect >= 0.8) return false;
    const b = this.bounds(tiles, false);
    return (b.maxX - b.minX) > (b.maxZ - b.minZ) * 1.15;
  }

  private measure(tiles: TileData[]) {
    const b = this.bounds(tiles, this.transposed);
    this.center.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2);
    this.extent = { w: b.maxX - b.minX, d: b.maxZ - b.minZ, h: Math.max(...tiles.map(t => t.pos.z)) + 1 };
  }

  /** Re-lay the existing board (e.g. after the phone is rotated): each tile is carried to its new spot. */
  relayout(tiles: TileData[]): Promise<void> {
    this.measure(tiles);
    this.buildTable();
    const ps: Promise<void>[] = [];
    for (const t of tiles) {
      const m = this.meshes.get(t.id); if (!m) continue;
      m.base = this.worldPos(t.pos);
      if (t.removed) continue;
      ps.push(this.carry(m, m.base.clone(), { lift: 0.45, delay: Math.random() * 0.25 }).then(() => this.setDown(m, 0.06)));
    }
    this.restackBox();
    return Promise.all(ps).then(() => undefined);
  }

  // ---------------- table: felt mat + tile box ----------------
  private buildTable() {
    this.table.traverse(o => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !Array.isArray(mat)) { (mat as THREE.MeshStandardMaterial).map?.dispose(); mat.dispose(); }
    });
    this.table.clear();
    const w = this.extent.w + 1.6, d = this.extent.d + 1.6;
    // Felt mat with a stitched leather border
    const border = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(w + 0.36, d + 0.36, 0.6), 6).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#2a1a12', roughness: 0.55, metalness: 0 }));
    border.position.y = FELT_Y - 0.001;
    const tex = feltTexture('#1f5a43');
    tex.repeat.set(w / 3, d / 3);
    const feltGeo = new THREE.ShapeGeometry(roundedRect(w, d, 0.5), 6).rotateX(-Math.PI / 2);
    // ShapeGeometry UVs are in shape units; scale them to the texture repeat
    const uv = feltGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + w / 2) / w, (uv.getY(i) + d / 2) / d);
    const felt = new THREE.Mesh(feltGeo, new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 }));
    felt.position.y = FELT_Y;
    border.receiveShadow = true; felt.receiveShadow = true;
    this.table.add(border, felt);
    this.buildBox();
  }

  /** A lacquered wooden tile box beside the mat; matched pairs are put away into it. */
  private buildBox() {
    const L = 2.6, W = 1.8, H = 1.0, t = 0.09;
    const behind = this.extent.d / 2 + 0.8 + W / 2 + 0.3;
    const side = this.extent.w / 2 + 0.8 + W / 2 + 0.3;
    const room = DAIS_RADIUS - 0.5;
    if (Math.hypot(0, behind) + L / 2 < room) { this.boxPos.set(0, 0, -behind); this.boxRot = 0; }
    else if (side + L / 2 < room) { this.boxPos.set(side, 0, -this.extent.d * 0.15); this.boxRot = Math.PI / 2; }
    else { this.boxPos.set(0, 0, -Math.min(behind, room - W / 2)); this.boxRot = 0; }
    const lacquer = new THREE.MeshPhysicalMaterial({ color: '#5a1d14', roughness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.12 });
    const inner = new THREE.MeshStandardMaterial({ color: '#2b0f0b', roughness: 0.9 });
    const box = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; box.add(m); return m;
    };
    add(new THREE.BoxGeometry(L, t, W), inner, 0, DAIS_TOP + t / 2, 0);
    add(new THREE.BoxGeometry(L, H, t), lacquer, 0, DAIS_TOP + H / 2, -W / 2 + t / 2);
    add(new THREE.BoxGeometry(L, H, t), lacquer, 0, DAIS_TOP + H / 2, W / 2 - t / 2);
    add(new THREE.BoxGeometry(t, H, W), lacquer, -L / 2 + t / 2, DAIS_TOP + H / 2, 0);
    add(new THREE.BoxGeometry(t, H, W), lacquer, L / 2 - t / 2, DAIS_TOP + H / 2, 0);
    // brass corner caps
    const brass = new THREE.MeshStandardMaterial({ color: '#c9a24a', metalness: 0.9, roughness: 0.3 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(new THREE.BoxGeometry(0.14, 0.14, 0.14), brass, sx * (L / 2 - 0.05), DAIS_TOP + H - 0.05, sz * (W / 2 - 0.05));
    this.boxFill = add(new THREE.BoxGeometry(L - 2 * t, 0.02, W - 2 * t), new THREE.MeshStandardMaterial({ color: '#efe4cc', roughness: 0.6 }), 0, DAIS_TOP + t, 0);
    this.boxFill.visible = false;
    box.position.copy(this.boxPos);
    box.rotation.y = this.boxRot;
    this.boxInner = { w: L - 2 * t - TW, d: W - 2 * t - TD * 0.6, floor: DAIS_TOP + t, rim: DAIS_TOP + H };
    this.table.add(box);
  }

  /** Where the n-th tile put away rests: a loose pile whose surface rises as the box fills. */
  private boxSlot(n: number): { pos: THREE.Vector3; yaw: number } {
    const fill = Math.min(this.boxInner.rim - this.boxInner.floor - TH - 0.05, n * 0.006);
    const r = (k: number) => { const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
    const local = new THREE.Vector3((r(1) - 0.5) * this.boxInner.w, this.boxInner.floor + fill + TH / 2, (r(2) - 0.5) * this.boxInner.d);
    local.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.boxRot);
    return { pos: local.add(this.boxPos), yaw: (r(3) - 0.5) * 0.9 + this.boxRot };
  }

  private updateFill() {
    if (!this.boxFill) return;
    const fill = Math.min(this.boxInner.rim - this.boxInner.floor - TH - 0.05, this.boxCount * 0.006);
    this.boxFill.visible = this.boxCount > 6;
    this.boxFill.position.y = this.boxInner.floor + Math.max(0.01, fill - 0.02);
  }

  /** Only the top few tiles in the box are drawn; the rest are under the pile. */
  private restackBox() {
    const show = 8;
    this.boxed.forEach((id, i) => {
      const m = this.meshes.get(id); if (!m || m.busy) return;
      const slot = this.boxSlot(i);
      m.root.position.copy(slot.pos); m.root.rotation.set(0, slot.yaw, 0);
      m.root.visible = i >= this.boxed.length - show;
    });
    this.updateFill();
  }

  // ---------------- lifecycle ----------------
  clear() {
    for (const m of this.meshes.values()) {
      this.group.remove(m.root);
      m.bodyMat.dispose(); m.faceMat.dispose();
      if (m.badge) { (m.badge.material as THREE.SpriteMaterial).map?.dispose(); m.badge.material.dispose(); }
      this.stage.tweens.cancel('tile' + m.id);
    }
    this.meshes.clear();
    this.debris = [];
    this.boxed = []; this.boxCount = 0;
    this.hintIds = []; this.selected = -1; this.hover = -1;
    this.clearGlow();
  }

  private makeMaterials(face: number) {
    const physical = this.stage.cfg.physical;
    const bodyMat = physical
      ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.34, metalness: 0, clearcoat: 0.85, clearcoatRoughness: 0.14, emissive: new THREE.Color('#000') })
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.02, emissive: new THREE.Color('#000') });
    const bump = this.atlas.bumps[face] ?? null;
    const faceMat = physical
      ? new THREE.MeshPhysicalMaterial({ map: this.atlas.textures[face], bumpMap: bump, bumpScale: 1.6, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.1 })
      : new THREE.MeshStandardMaterial({ map: this.atlas.textures[face], roughness: 0.4 });
    return { bodyMat, faceMat };
  }

  build(tiles: TileData[], animate = true): Promise<void> {
    this.clear();
    this.transposed = this.wantTransposed(tiles);
    this.measure(tiles);
    this.buildTable();
    this.stage.fitShadow(Math.hypot(this.extent.w, this.extent.d) / 2 + 2.5);
    // Deal bottom layer first, sweeping across the board like a hand laying tiles.
    const order = [...tiles].sort((a, b) => a.pos.z - b.pos.z || a.pos.y - b.pos.y || a.pos.x - b.pos.x);
    const promises: Promise<void>[] = [];
    const span = Math.min(1.6, 0.4 + tiles.length * 0.009);
    order.forEach((t, i) => {
      const { bodyMat, faceMat } = this.makeMaterials(t.face);
      const body = new THREE.Mesh(this.bodyGeo, bodyMat);
      const face = new THREE.Mesh(this.faceGeo, faceMat);
      face.position.y = TH / 2 + 0.003;
      body.castShadow = true; body.receiveShadow = true; face.receiveShadow = true;
      body.userData.tileId = t.id; face.userData.tileId = t.id;
      const root = new THREE.Group();
      root.add(body, face);
      const base = this.worldPos(t.pos);
      root.position.copy(base);
      const tm: TileMesh = { id: t.id, root, body, face, bodyMat, faceMat, base, lift: 0, liftTarget: 0, shownFace: t.face, hidden: t.removed, busy: false, gold: t.gold };
      this.meshes.set(t.id, tm);
      this.group.add(root);
      this.applyAttributes(t);
      if (t.removed) { this.boxed.push(t.id); this.boxCount++; return; }
      if (animate) {
        // Each tile is set down from a few centimetres up and drops under gravity.
        const h = 0.9 + Math.random() * 0.5;
        const drop = dropProfile(h, 0.14);
        const tiltX = (Math.random() - 0.5) * 0.08, tiltZ = (Math.random() - 0.5) * 0.08;
        root.position.y = base.y + h;
        root.rotation.set(tiltX, 0, tiltZ);
        root.visible = false;
        tm.busy = true;
        const delay = 0.1 + (i / tiles.length) * span;
        let landed = false;
        promises.push(this.stage.tweens.add(drop.dur, k => {
          root.visible = true;
          const tt = k * drop.dur;
          root.position.y = base.y + drop.at(tt);
          const settle = Math.min(1, tt / drop.impact);
          root.rotation.set(tiltX * (1 - settle), 0, tiltZ * (1 - settle));
          if (!landed && tt >= drop.impact) { landed = true; this.impact(0.35 + h * 0.2); }
        }, { ease: ease.linear, delay, tag: 'tile' + t.id }).then(() => { tm.busy = false; root.position.copy(base); root.rotation.set(0, 0, 0); }));
      }
    });
    this.restackBox();
    return Promise.all(promises).then(() => undefined);
  }

  /** Visual state for gold / bomb / lock / mist. */
  applyAttributes(t: TileData, free?: boolean, matches = 0) {
    const m = this.meshes.get(t.id);
    if (!m) return;
    m.gold = t.gold;
    m.bodyMat.color.set(t.gold ? '#ffd76a' : t.bomb ? '#ffb9a8' : '#ffffff');
    m.bodyMat.metalness = t.gold ? 0.55 : 0;
    m.bodyMat.roughness = t.gold ? 0.22 : 0.34;
    const showBack = t.mist && free === false;
    const want = showBack ? -1 : t.face;
    if (want !== m.shownFace) {
      if (m.shownFace === -1 && want !== -1) this.flipReveal(m, t.face);
      else this.setFace(m, want);
    }
    let key = '';
    if (t.bomb) key = 'bomb' + t.bomb;
    else if (t.lock > matches) key = 'lock' + (t.lock - matches);
    if (key !== m.badgeKey) {
      if (m.badge) { m.root.remove(m.badge); (m.badge.material as THREE.SpriteMaterial).map?.dispose(); m.badge.material.dispose(); m.badge = undefined; }
      if (key) {
        const kind = key.startsWith('bomb') ? 'bomb' : 'lock';
        const n = kind === 'bomb' ? t.bomb : t.lock - matches;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: badgeTexture(kind, n), depthTest: false, transparent: true }));
        sp.scale.setScalar(0.6);
        sp.position.set(0.32, TH / 2 + 0.42, -0.42);
        sp.renderOrder = 10;
        m.root.add(sp);
        m.badge = sp;
      }
      m.badgeKey = key;
    }
    if (free !== undefined) {
      const lockedOut = t.lock > matches;
      const dim = this.dimBlocked && (!free || lockedOut);
      m.faceMat.color.setScalar(dim ? 0.7 : 1);
      m.bodyMat.color.multiplyScalar(dim ? 0.84 : 1);
    }
  }

  private setFace(m: TileMesh, face: number) {
    m.faceMat.map = face < 0 ? this.atlas.back : this.atlas.textures[face];
    const mat = m.faceMat as THREE.MeshPhysicalMaterial;
    if ('bumpMap' in mat) mat.bumpMap = face < 0 ? null : (this.atlas.bumps[face] ?? null);
    m.faceMat.needsUpdate = true;
    m.shownFace = face;
  }

  /** Mist lifts: the face turns over like a card on its long edge. */
  private flipReveal(m: TileMesh, face: number) {
    let swapped = false;
    this.stage.tweens.add(0.42, k => {
      m.face.scale.x = Math.max(0.02, Math.abs(Math.cos(k * Math.PI)));
      if (k > 0.5 && !swapped) { swapped = true; this.setFace(m, face); }
    }, { tag: 'flip' + m.id, ease: ease.minJerk }).then(() => { m.face.scale.x = 1; });
    m.shownFace = face;
  }

  refreshAll(tiles: TileData[], free: boolean[], matches: number) {
    for (const t of tiles) if (!t.removed) this.applyAttributes(t, free[t.id], matches);
  }

  setSelected(id: number) {
    if (this.selected >= 0) { const m = this.meshes.get(this.selected); if (m) m.liftTarget = 0; }
    this.selected = id;
    if (id >= 0) { const m = this.meshes.get(id); if (m) m.liftTarget = 0.24; }
  }

  setHint(ids: number[]) { this.hintIds = ids; }
  setHover(id: number) { this.hover = id; }

  // ---------------- motion primitives ----------------
  /** Hand move from where the tile is now to `to` (its resting center), arcing over the stack. */
  private carry(m: TileMesh, to: THREE.Vector3, opts: { lift?: number; delay?: number; yaw?: number; speed?: number } = {}): Promise<void> {
    m.busy = true;
    this.stage.tweens.cancel('tile' + m.id);
    const p0 = m.root.position.clone();
    const r0 = m.root.rotation.y;
    const yaw = opts.yaw ?? 0;
    const dist = p0.distanceTo(to);
    const dur = Math.min(0.75, 0.2 + dist * 0.03) / (opts.speed ?? 1);
    const clear = Math.max(p0.y, to.y) + (opts.lift ?? 0.6) + Math.min(1.2, dist * 0.06);
    return this.stage.tweens.add(dur, k => {
      m.root.position.lerpVectors(p0, to, k);
      // vertical: rise to clearance, travel, come down (a hand lifting over the other tiles)
      const up = Math.sin(Math.PI * Math.min(1, k * 1.0));
      m.root.position.y = THREE.MathUtils.lerp(p0.y, to.y, k) + (clear - Math.max(p0.y, to.y)) * up;
      m.root.rotation.y = THREE.MathUtils.lerp(r0, yaw, k);
    }, { ease: ease.minJerk, delay: opts.delay ?? 0, tag: 'tile' + m.id });
  }

  /** Let go just above the rest spot: the last few millimetres are a gravity drop. */
  private setDown(m: TileMesh, h: number): Promise<void> {
    const rest = m.root.position.clone();
    const drop = dropProfile(h, 0.12);
    let landed = false;
    return this.stage.tweens.add(drop.dur, k => {
      const tt = k * drop.dur;
      m.root.position.y = rest.y + drop.at(tt);
      if (!landed && tt >= drop.impact) { landed = true; this.impact(0.25 + h); }
    }, { ease: ease.linear, tag: 'tile' + m.id }).then(() => { m.root.position.y = rest.y; m.busy = false; });
  }

  /** A pinned tile rattles against its neighbours: a damped spring, not a wiggle. */
  shakeTile(id: number) {
    const m = this.meshes.get(id); if (!m || m.busy) return;
    const x0 = m.base.x, w = 46, zeta = 0.16, A = 0.035;
    this.impact(0.15);
    this.stage.tweens.add(0.5, k => {
      const t = k * 0.5;
      m.root.position.x = x0 + A * Math.exp(-zeta * w * t) * Math.sin(w * t);
    }, { ease: ease.linear, tag: 'shake' + id }).then(() => { m.root.position.x = x0; });
  }

  /** A matched pair is picked up together and put away in the tile box. */
  animateMatch(a: number, b: number, _color: string): Promise<void> {
    const pair = [this.meshes.get(a), this.meshes.get(b)].filter(Boolean) as TileMesh[];
    this.setSelected(-1);
    const jobs = pair.map((m, i) => {
      m.hidden = true; // off the board for picking from now on
      const slot = this.boxSlot(this.boxCount++);
      this.boxed.push(m.id);
      const above = slot.pos.clone(); above.y = this.boxInner.rim + 0.7;
      // pick up
      m.busy = true;
      this.stage.tweens.cancel('tile' + m.id);
      const p0 = m.root.position.clone();
      return this.stage.tweens.add(0.14, k => { m.root.position.y = p0.y + 0.45 * k; }, { ease: ease.minJerk, delay: i * 0.05, tag: 'tile' + m.id })
        .then(() => this.carry(m, above, { lift: 0.3, yaw: slot.yaw, speed: 1.1 }))
        .then(() => {
          // release: free fall into the box
          const start = m.root.position.clone();
          const h = start.y - slot.pos.y;
          const drop = dropProfile(h, 0.2);
          let landed = false;
          m.busy = true;
          return this.stage.tweens.add(drop.dur, k => {
            const tt = k * drop.dur;
            m.root.position.set(
              THREE.MathUtils.lerp(start.x, slot.pos.x, Math.min(1, tt / drop.impact)),
              slot.pos.y + drop.at(tt),
              THREE.MathUtils.lerp(start.z, slot.pos.z, Math.min(1, tt / drop.impact)));
            if (!landed && tt >= drop.impact) { landed = true; this.impact(0.6); }
          }, { ease: ease.linear, tag: 'tile' + m.id });
        })
        .then(() => { m.busy = false; m.liftTarget = 0; m.lift = 0; this.restackBox(); });
    });
    return Promise.all(jobs).then(() => undefined);
  }

  /** Undo: the tile is taken back out of the box and set in its old place. */
  restore(id: number) {
    const m = this.meshes.get(id); if (!m) return;
    this.stage.tweens.cancel('tile' + id);
    const idx = this.boxed.indexOf(id);
    if (idx >= 0) this.boxed.splice(idx, 1);
    this.boxCount = Math.max(0, this.boxCount - 1);
    if (!m.root.visible) { const s = this.boxSlot(this.boxCount); m.root.position.copy(s.pos); m.root.rotation.set(0, s.yaw, 0); }
    m.root.visible = true; m.root.scale.setScalar(1);
    m.bodyMat.emissive.set('#000');
    m.lift = 0;
    const above = m.base.clone(); above.y += 0.08;
    this.carry(m, above, { lift: 0.5 }).then(() => { m.root.rotation.set(0, 0, 0); return this.setDown(m, 0.08); })
      .then(() => { m.hidden = false; m.root.position.copy(m.base); });
    this.restackBox();
  }

  /**
   * Shuffle as players do it: every tile is turned face down, the pile is washed
   * around on the felt, then each is turned back up with its new face.
   */
  shuffleAnim(tiles: TileData[], free: boolean[], matches: number): Promise<void> {
    const ps: Promise<void>[] = [];
    for (const t of tiles) {
      if (t.removed) continue;
      const m = this.meshes.get(t.id); if (!m) continue;
      m.busy = true;
      this.stage.tweens.cancel('tile' + t.id);
      const base = m.base.clone();
      const delay = Math.random() * 0.2;
      const off = new THREE.Vector3((Math.random() - 0.5) * 0.7, 0, (Math.random() - 0.5) * 0.5);
      const flip = (from: number, to: number) => this.stage.tweens.add(0.32, k => {
        m.root.rotation.x = THREE.MathUtils.lerp(from, to, k);
        m.root.position.y = base.y + Math.sin(Math.PI * k) * 0.78; // clear the felt while turning
      }, { ease: ease.minJerk, tag: 'tile' + t.id });
      ps.push(this.stage.tweens.add(0.001, () => undefined, { delay, tag: 'tile' + t.id })
        .then(() => flip(0, Math.PI))
        .then(() => { this.impact(0.2); m.shownFace = -2; this.applyAttributes(t, free[t.id], matches); })
        .then(() => this.stage.tweens.add(0.5, k => {
          const s = Math.sin(Math.PI * k);
          m.root.position.set(base.x + off.x * s, base.y + 0.02, base.z + off.z * s);
          m.root.rotation.y = off.x * 0.6 * s;
        }, { ease: ease.inOutCubic, tag: 'tile' + t.id }))
        .then(() => flip(Math.PI, Math.PI * 2))
        .then(() => { m.root.rotation.set(0, 0, 0); m.root.position.copy(base); m.busy = false; this.impact(0.18); }));
    }
    return Promise.all(ps).then(() => undefined);
  }

  /** Bombs throw their own tiles and knock nearby ones across the felt. */
  explode(ids: number[]) {
    const centers = ids.map(id => this.meshes.get(id)?.root.position.clone()).filter(Boolean) as THREE.Vector3[];
    for (const c of centers) this.burst(c, '#ff5a1a', 90);
    for (const m of this.meshes.values()) {
      if (m.hidden) continue;
      let best = Infinity, from: THREE.Vector3 | null = null;
      for (const c of centers) { const d = m.root.position.distanceTo(c); if (d < best) { best = d; from = c; } }
      if (!from || best > 3.2) continue;
      const power = ids.includes(m.id) ? 1 : Math.max(0, 1 - best / 3.2) * 0.7;
      if (power <= 0.05) continue;
      const dir = m.root.position.clone().sub(from); dir.y = 0;
      if (dir.lengthSq() < 1e-4) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      dir.normalize();
      m.busy = true; m.hidden = true;
      this.stage.tweens.cancel('tile' + m.id);
      if (ids.includes(m.id)) m.bodyMat.emissive.set('#5a1200');
      this.debris.push({
        m, resting: false,
        vel: new THREE.Vector3(dir.x * 18 * power, 26 * power + 6, dir.z * 18 * power),
        spin: new THREE.Vector3((Math.random() - 0.5) * 30 * power, (Math.random() - 0.5) * 16 * power, (Math.random() - 0.5) * 30 * power),
      });
    }
  }

  private stepDebris(dt: number) {
    const floor = DAIS_TOP + TH / 2;
    for (const d of this.debris) {
      if (d.resting) continue;
      const p = d.m.root.position;
      // a few substeps keep fast pieces from tunnelling through the table
      const n = 4, h = dt / n;
      for (let s = 0; s < n; s++) {
        d.vel.y -= G * h;
        p.addScaledVector(d.vel, h);
        d.m.root.rotation.x += d.spin.x * h; d.m.root.rotation.y += d.spin.y * h; d.m.root.rotation.z += d.spin.z * h;
        if (p.y < floor) {
          p.y = floor;
          if (d.vel.y < -3) this.impact(Math.min(1, -d.vel.y / 40));
          d.vel.y = -d.vel.y * 0.3;            // restitution of a tile on felt
          d.vel.x *= 0.6; d.vel.z *= 0.6;     // friction
          d.spin.multiplyScalar(0.5);
          // settle flat (face up or down, whichever is nearer)
          const rx = d.m.root.rotation.x, rz = d.m.root.rotation.z;
          d.m.root.rotation.x = Math.round(rx / Math.PI) * Math.PI + (rx - Math.round(rx / Math.PI) * Math.PI) * 0.5;
          d.m.root.rotation.z = Math.round(rz / Math.PI) * Math.PI + (rz - Math.round(rz / Math.PI) * Math.PI) * 0.5;
          if (Math.abs(d.vel.y) < 1.2 && d.vel.length() < 1.5) { d.resting = true; d.m.root.rotation.x = Math.round(rx / Math.PI) * Math.PI; d.m.root.rotation.z = Math.round(rz / Math.PI) * Math.PI; break; }
        }
      }
    }
  }

  burst(at: THREE.Vector3, color: string, n: number) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = at.x; pos[i * 3 + 1] = at.y; pos[i * 3 + 2] = at.z;
      const a = Math.random() * Math.PI * 2, e = Math.random() * Math.PI - Math.PI / 2, s = 3 + Math.random() * 5;
      vel[i * 3] = Math.cos(a) * Math.cos(e) * s; vel[i * 3 + 1] = Math.abs(Math.sin(e)) * s + 2; vel[i * 3 + 2] = Math.sin(a) * Math.cos(e) * s;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color, size: 0.3, map: sparkTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const pts = new THREE.Points(geo, mat);
    this.group.add(pts);
    this.sparks.push({ pts, vel, life: 1 });
  }

  fireworks(count = 8) {
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        const p = new THREE.Vector3((Math.random() - 0.5) * 18, 6 + Math.random() * 6, (Math.random() - 0.5) * 12);
        const cols = ['#ffd76a', '#ff6a8a', '#6ad4ff', '#a6ff6a', '#ffffff', this.stage.biome.accent];
        this.burst(p, cols[i % cols.length], 120);
      }, i * 220);
    }
  }

  // ---------------- clue glow ----------------
  /** A soft pool of lantern light on the felt around an area — never on a single tile. */
  glowAround(ids: number[], seconds = 6) {
    this.clearGlow();
    const pts = ids.map(id => this.meshes.get(id)?.base).filter(Boolean) as THREE.Vector3[];
    if (!pts.length) return;
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const spread = Math.max(...pts.map(p => Math.hypot(p.x - c.x, p.z - c.z)));
    const r = spread + 2.2;
    const tex = (() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 128;
      const g = cv.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255,214,140,0.9)'); grad.addColorStop(0.55, 'rgba(255,190,110,0.35)'); grad.addColorStop(1, 'rgba(255,180,90,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(cv);
    })();
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    // offset the pool so the exact tiles are not at its centre
    glow.position.set(c.x + (Math.random() - 0.5) * spread * 0.8, FELT_Y + 0.01, c.z + (Math.random() - 0.5) * spread * 0.8);
    this.group.add(glow);
    this.glow = glow; this.glowLife = seconds;
  }

  private clearGlow() {
    if (!this.glow) return;
    this.group.remove(this.glow);
    this.glow.geometry.dispose();
    const mat = this.glow.material as THREE.MeshBasicMaterial; mat.map?.dispose(); mat.dispose();
    this.glow = null;
  }

  // ---------------- picking & camera ----------------
  pick(ndc: THREE.Vector2): number {
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    const targets: THREE.Object3D[] = [];
    for (const m of this.meshes.values()) if (m.root.visible && !m.hidden) targets.push(m.body, m.face);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return hit ? (hit.object.userData.tileId as number) : -1;
  }

  /** Screen position (CSS px) of a tile's top face. */
  screenOf(id: number): { x: number; y: number } | null {
    const m = this.meshes.get(id); if (!m) return null;
    const v = m.base.clone(); v.y += TH / 2;
    v.project(this.stage.camera);
    return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight };
  }

  /**
   * Places the camera so the whole board fits between the HUD bars: projects the
   * board's bounding box and searches for the closest distance (and a small
   * forward/back target shift) that keeps every corner inside the safe area.
   */
  framing(): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const cam = this.stage.camera;
    const W = Math.max(1, this.stage.renderer.domElement.clientWidth || window.innerWidth);
    const H = Math.max(1, this.stage.renderer.domElement.clientHeight || window.innerHeight);
    const ins = this.safeInsets();
    const safe = { x0: -1 + 2 * ins.left / W, x1: 1 - 2 * ins.right / W, y0: -1 + 2 * ins.bottom / H, y1: 1 - 2 * ins.top / H };
    // Measured on phones: turned boards read best at a lower angle, square ones from higher up.
    const pitch = cam.aspect < 0.8 ? (this.transposed ? 0.98 : 1.25) : 0.98;
    const hw = this.extent.w / 2 + 0.3, hd = this.extent.d / 2 + 0.3;
    const yTop = DAIS_TOP + this.extent.h * TH + 0.3;
    const corners: THREE.Vector3[] = [];
    for (const x of [-hw, hw]) for (const z of [-hd, hd]) for (const y of [DAIS_TOP, yTop]) corners.push(new THREE.Vector3(x, y, z));
    const probe = cam.clone();
    probe.aspect = W / H; probe.updateProjectionMatrix();
    const v = new THREE.Vector3();
    const place = (dist: number, tz: number) => {
      const target = new THREE.Vector3(0, DAIS_TOP + 0.4, tz);
      probe.position.set(0, target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch));
      probe.lookAt(target);
      probe.updateMatrixWorld();
      return target;
    };
    const fits = () => corners.every(c => {
      v.copy(c).project(probe);
      return v.z < 1 && v.x >= safe.x0 && v.x <= safe.x1 && v.y >= safe.y0 && v.y <= safe.y1;
    });
    let best = { dist: 80, tz: 0 };
    for (let tz = -3; tz <= 3.001; tz += 0.5) {
      let lo = 4, hi = 90;
      place(hi, tz);
      if (!fits()) continue;
      for (let k = 0; k < 22; k++) { const mid = (lo + hi) / 2; place(mid, tz); if (fits()) hi = mid; else lo = mid; }
      if (hi < best.dist) best = { dist: hi, tz };
    }
    const dist = Math.max(best.dist, 9);
    const target = place(dist, best.tz);
    return { pos: probe.position.clone(), target };
  }

  /** On-screen width of one tile in CSS px (diagnostics and tests). */
  tileScreenWidth(): number {
    const cam = this.stage.camera;
    const a = new THREE.Vector3(-TW / 2, DAIS_TOP + TH, 0).project(cam), b = new THREE.Vector3(TW / 2, DAIS_TOP + TH, 0).project(cam);
    return Math.abs(b.x - a.x) / 2 * window.innerWidth;
  }

  /** Nearest tile (by its top-face center on screen) among `ids`, within `radius` CSS px. */
  nearestOnScreen(px: number, py: number, ids: number[], radius: number): number {
    let bestId = -1, bestD = radius;
    for (const id of ids) {
      const m = this.meshes.get(id);
      if (!m || m.hidden) continue;
      const s = this.screenOf(id)!;
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bestD) { bestD = d; bestId = id; }
    }
    return bestId;
  }

  /** Point on the board plane under the given NDC coordinate. */
  boardPoint(ndc: THREE.Vector2): THREE.Vector3 | null {
    this.raycaster.setFromCamera(ndc, this.stage.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(DAIS_TOP + TH));
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, out);
  }

  private update(dt: number) {
    this.t += dt;
    for (const m of this.meshes.values()) {
      if (m.hidden || m.busy) continue;
      let target = m.liftTarget;
      if (m.id === this.hover && m.id !== this.selected) target = 0.05;
      // critically damped approach: a hand lifting, no overshoot
      m.lift += (target - m.lift) * Math.min(1, dt * 16);
      const isHint = this.hintIds.includes(m.id);
      m.root.position.y = m.base.y + m.lift + (isHint ? Math.abs(Math.sin(this.t * 3.5)) * 0.14 : 0);
      const e = m.id === this.selected ? 0.22 : isHint ? 0.16 + Math.sin(this.t * 5) * 0.08 : m.id === this.hover ? 0.06 : 0;
      const col = m.id === this.selected ? '#ffcf6a' : isHint ? '#55d8ff' : '#ffffff';
      if (e === 0 && m.gold) m.bodyMat.emissive.set('#ffaa00').multiplyScalar(0.14 + Math.sin(this.t * 3 + m.id) * 0.06);
      else m.bodyMat.emissive.set(col).multiplyScalar(e);
      m.faceMat.emissive.set(col).multiplyScalar(e * 0.4);
    }
    if (this.debris.length) this.stepDebris(dt);
    if (this.glow) {
      this.glowLife -= dt;
      const mat = this.glow.material as THREE.MeshBasicMaterial;
      const fadeIn = Math.min(1, (6 - this.glowLife) * 2), fadeOut = Math.min(1, this.glowLife);
      mat.opacity = Math.max(0, Math.min(fadeIn, fadeOut)) * (0.55 + Math.sin(this.t * 2.4) * 0.15);
      if (this.glowLife <= 0) this.clearGlow();
    }
    for (const s of this.sparks) {
      s.life -= dt * 0.9;
      const a = s.pts.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i++) {
        s.vel[i * 3 + 1] -= 9 * dt;
        a.setXYZ(i, a.getX(i) + s.vel[i * 3] * dt, a.getY(i) + s.vel[i * 3 + 1] * dt, a.getZ(i) + s.vel[i * 3 + 2] * dt);
      }
      a.needsUpdate = true;
      (s.pts.material as THREE.PointsMaterial).opacity = Math.max(0, s.life);
    }
    const dead = this.sparks.filter(s => s.life <= 0);
    for (const s of dead) { this.group.remove(s.pts); s.pts.geometry.dispose(); (s.pts.material as THREE.Material).dispose(); }
    if (dead.length) this.sparks = this.sparks.filter(s => s.life > 0);
  }
}
