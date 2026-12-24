// The cube: real cubies that keep their own position, so any layer on any axis can turn.
// Everything is drawn with two instanced meshes (frame and tiles), whatever the size.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BLANK, GRID } from './atlas';
import type { Tier } from './device';
import type { Theme } from './themes';
import { ease, Tweens } from './tween';

export type Axis = 'x' | 'y' | 'z';
export const FACE = { F: 0, R: 1, B: 2, L: 3, U: 4, D: 5 } as const;

// Per face: outward normal, then the directions in which columns and rows increase.
const FACES: { n: THREE.Vector3; right: THREE.Vector3; down: THREE.Vector3 }[] = [
  { n: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0), down: new THREE.Vector3(0, -1, 0) },
  { n: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 0, -1), down: new THREE.Vector3(0, -1, 0) },
  { n: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(-1, 0, 0), down: new THREE.Vector3(0, -1, 0) },
  { n: new THREE.Vector3(-1, 0, 0), right: new THREE.Vector3(0, 0, 1), down: new THREE.Vector3(0, -1, 0) },
  { n: new THREE.Vector3(0, 1, 0), right: new THREE.Vector3(1, 0, 0), down: new THREE.Vector3(0, 0, 1) },
  { n: new THREE.Vector3(0, -1, 0), right: new THREE.Vector3(1, 0, 0), down: new THREE.Vector3(0, 0, -1) },
];

export interface TileLook {
  glyph?: number;
  /** 0 hides the letter, values in between leave a faint one. */
  inkAlpha?: number;
  color?: string;
  ink?: string;
  /** 0 is the cube's own surface, 1 is glossy enamel. */
  enamel?: number;
  glow?: number;
  lift?: number;
}

interface Tile { m: THREE.Matrix4; pos: THREE.Vector3; flip: number; lift: number; pop: number }
interface Cubie { m: THREE.Matrix4; pos: THREE.Vector3 }

const TILE_PARS = /* glsl */`
  uniform sampler2D uAtlas; uniform sampler2D uSkin; uniform float uSkinAmount; uniform float uRelief;
  varying vec3 vTile; varying vec3 vTint; varying vec3 vInk; varying vec4 vMisc; varying vec2 vSeed;
  float glyphMask = 0.0;
  vec2 glyphUv() {
    float g = floor(vMisc.x + 0.5);
    vec2 cell = vec2(mod(g, ${GRID}.0), ${GRID - 1}.0 - floor(g / ${GRID}.0));
    return (cell + clamp(vTile.xy, 0.02, 0.98)) / ${GRID}.0;
  }`;

function tileMaterial(theme: Theme, tier: Tier, uniforms: Record<string, THREE.IUniform>): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    metalness: theme.metal, roughness: theme.rough,
    clearcoat: tier.clearcoat ? theme.coat : 0, clearcoatRoughness: 0.18,
    envMapIntensity: theme.light,
  });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aTint; attribute vec3 aInk; attribute vec4 aMisc; attribute vec2 aSeed;
        varying vec3 vTile; varying vec3 vTint; varying vec3 vInk; varying vec4 vMisc; varying vec2 vSeed;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTile = vec3(position.xy + 0.5, step(0.5, normal.z)); vTint = aTint; vInk = aInk; vMisc = aMisc; vSeed = aSeed;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${TILE_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float skin = texture2D(uSkin, vTile.xy * 0.42 + vSeed).r * 2.0;
        vec3 surface = vTint * mix(1.0, skin, uSkinAmount * (1.0 - vMisc.z * 0.85));
        glyphMask = texture2D(uAtlas, glyphUv()).r * vMisc.y * step(0.5, vTile.z);
        diffuseColor.rgb = mix(surface, vInk, glyphMask);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(roughnessFactor, 0.3, vMisc.z), 0.62, glyphMask);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor *= (1.0 - vMisc.z) * (1.0 - glyphMask);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 guv = glyphUv();
          float amount = -0.016 * uRelief * smoothstep(0.3, 0.9, vMisc.y) * step(0.5, vTile.z);
          float h = texture2D(uAtlas, guv).g;
          vec2 dh = vec2(dFdx(h), dFdy(h)) * amount;
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          vec3 r1 = cross(py, normal), r2 = cross(normal, px);
          float det = dot(px, r1) * faceDirection;
          vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vMisc.w;`);
  };
  return mat;
}

function tileGeometry(bevel: number): THREE.BufferGeometry {
  const s = 0.5, r = 0.13, b = 0.035;
  const shape = new THREE.Shape();
  const k = s - b;
  shape.moveTo(-k + r, -k);
  shape.lineTo(k - r, -k); shape.quadraticCurveTo(k, -k, k, -k + r);
  shape.lineTo(k, k - r); shape.quadraticCurveTo(k, k, k - r, k);
  shape.lineTo(-k + r, k); shape.quadraticCurveTo(-k, k, -k, k - r);
  shape.lineTo(-k, -k + r); shape.quadraticCurveTo(-k, -k, -k + r, -k);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: bevel, curveSegments: bevel + 2 });
  g.translate(0, 0, -0.1 - b); // front surface at z = 0
  return g;
}

export class Cube {
  readonly group = new THREE.Group();
  private tiles: Tile[] = [];
  private cubies: Cubie[] = [];
  private tileMesh: THREE.InstancedMesh;
  private bodyMesh: THREE.InstancedMesh;
  private tint: THREE.InstancedBufferAttribute;
  private ink: THREE.InstancedBufferAttribute;
  private misc: THREE.InstancedBufferAttribute;
  private bodyMetal: THREE.InstancedBufferAttribute;
  private index: number[][][] = [];
  private spin: { axis: Axis; layer: number; angle: number } | null = null;
  private dirty = true;
  private readonly cell: number;

  constructor(readonly size: number, readonly theme: Theme, tier: Tier, atlas: THREE.Texture, skin: THREE.Texture, private tweens: Tweens) {
    const n = size, cell = this.cell = 1 / n, last = n - 1;
    for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) for (let z = 0; z < n; z++) {
      if (x > 0 && x < last && y > 0 && y < last && z > 0 && z < last) continue;
      const pos = new THREE.Vector3(x - last / 2, y - last / 2, z - last / 2).multiplyScalar(cell);
      this.cubies.push({ m: new THREE.Matrix4().makeTranslation(pos), pos });
    }
    FACES.forEach(f => {
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        const pos = f.n.clone().multiplyScalar(0.5)
          .addScaledVector(f.right, (c - last / 2) * cell)
          .addScaledVector(f.down, (r - last / 2) * cell);
        const m = new THREE.Matrix4().makeBasis(f.right, f.down.clone().negate(), f.n).setPosition(pos);
        this.tiles.push({ m, pos: pos.clone(), flip: 0, lift: 0, pop: 0 });
      }
    });

    const bodyGeo = new RoundedBoxGeometry(cell * 0.985, cell * 0.985, cell * 0.985, tier.bevel, cell * 0.09);
    this.bodyMetal = new THREE.InstancedBufferAttribute(new Float32Array(this.cubies.length).fill(theme.bodyMetal), 1);
    bodyGeo.setAttribute('aMetal', this.bodyMetal);
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 1, envMapIntensity: theme.light });
    bodyMat.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aMetal; varying float vMetal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMetal = aMetal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vMetal;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vMetal;');
    };
    this.bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, this.cubies.length);
    const bodyColor = new THREE.Color(theme.body);
    this.cubies.forEach((_, i) => this.bodyMesh.setColorAt(i, bodyColor));

    const count = this.tiles.length, geo = tileGeometry(tier.bevel);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.ink = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.misc = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    const seeds = new Float32Array(count * 2).map(() => Math.random());
    geo.setAttribute('aTint', this.tint);
    geo.setAttribute('aInk', this.ink);
    geo.setAttribute('aMisc', this.misc);
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 2));
    this.tileMesh = new THREE.InstancedMesh(geo, tileMaterial(theme, tier, {
      uAtlas: { value: atlas }, uSkin: { value: skin }, uSkinAmount: { value: theme.skin }, uRelief: { value: theme.relief },
    }), count);
    this.tileMesh.frustumCulled = this.bodyMesh.frustumCulled = false;
    this.group.add(this.bodyMesh, this.tileMesh);
    for (let i = 0; i < count; i++) this.write(i, { glyph: BLANK, inkAlpha: 0, color: theme.tile, ink: theme.ink, enamel: 0, glow: 0 });
    this.reindex();
    this.update();
  }

  dispose() {
    for (const mesh of [this.tileMesh, this.bodyMesh]) {
      mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); mesh.dispose();
    }
    this.group.removeFromParent();
  }

  /** Tile currently showing at a face, row and column. */
  at(face: number, row: number, col: number): number { return this.index[face][row][col]; }

  /** Works out which tile sits where, from the positions themselves. */
  private reindex() {
    const n = this.size, grid = (v: number) => Math.round(v * n + (n - 1) / 2);
    this.index = FACES.map(() => Array.from({ length: n }, () => new Array<number>(n).fill(-1)));
    const normal = new THREE.Vector3();
    this.tiles.forEach((t, i) => {
      normal.setFromMatrixColumn(t.m, 2);
      const face = FACES.findIndex(f => f.n.dot(normal) > 0.9);
      this.index[face][grid(t.pos.dot(FACES[face].down))][grid(t.pos.dot(FACES[face].right))] = i;
    });
  }

  private write(i: number, look: TileLook) {
    if (look.color) { tmpColor.set(look.color); this.tint.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b); this.tint.needsUpdate = true; }
    if (look.ink) { tmpColor.set(look.ink); this.ink.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b); this.ink.needsUpdate = true; }
    if (look.glyph !== undefined) this.misc.setX(i, look.glyph);
    if (look.inkAlpha !== undefined) this.misc.setY(i, look.inkAlpha);
    if (look.enamel !== undefined) this.misc.setZ(i, look.enamel);
    if (look.glow !== undefined) this.misc.setW(i, look.glow);
    this.misc.needsUpdate = true;
    if (look.lift !== undefined && this.tiles[i].lift !== look.lift) { this.tiles[i].lift = look.lift; this.dirty = true; }
  }

  paint(face: number, row: number, col: number, look: TileLook) { this.write(this.at(face, row, col), look); }

  /** Lifts a tile off the cube, turns it over and sets it down with a new look. */
  flip(face: number, row: number, col: number, look: TileLook, delay = 0): Promise<void> {
    const i = this.at(face, row, col), tile = this.tiles[i];
    let turned = false;
    return this.tweens.run(0.42, k => {
      if (k >= 0.5 && !turned) { turned = true; this.write(i, look); }
      tile.flip = k < 0.5 ? k * Math.PI : (k - 1) * Math.PI;
      tile.pop = Math.sin(k * Math.PI) * 0.5;
      this.dirty = true;
    }, ease.inOut, delay);
  }

  /** A short nudge outward, for a typed letter or a solved word. */
  bump(face: number, row: number, col: number, amount = 0.1, delay = 0): Promise<void> {
    const tile = this.tiles[this.at(face, row, col)];
    return this.tweens.run(0.22, k => { tile.pop = Math.sin(k * Math.PI) * amount; this.dirty = true; }, ease.linear, delay);
  }

  /** Recolours the frame of one horizontal layer. */
  paintLayer(layer: number, color: string, metal: number) {
    const y = ((this.size - 1) / 2 - layer) * this.cell;
    tmpColor.set(color);
    this.cubies.forEach((c, i) => {
      if (Math.abs(c.pos.y - y) > this.cell / 2) return;
      this.bodyMesh.setColorAt(i, tmpColor);
      this.bodyMetal.setX(i, metal);
    });
    this.bodyMesh.instanceColor!.needsUpdate = true;
    this.bodyMetal.needsUpdate = true;
  }

  /** Holds a layer part-way through a turn, following a finger. */
  hold(axis: Axis, layer: number, angle: number) { this.spin = { axis, layer, angle }; this.dirty = true; }
  get heldAngle() { return this.spin?.angle ?? 0; }

  /** Finishes a turn from wherever the layer is now. quarters = 0 lets it spring back. */
  async release(quarters: number, dur = 0.28): Promise<void> {
    const spin = this.spin;
    if (!spin) return;
    const from = spin.angle, to = quarters * Math.PI / 2;
    await this.tweens.run(dur, k => { spin.angle = from + (to - from) * k; this.dirty = true; }, quarters ? ease.detent : ease.out);
    this.commit(spin.axis, spin.layer, quarters);
    this.spin = null;
    this.dirty = true;
  }

  async turn(axis: Axis, layer: number, quarters: number, dur = 0.34): Promise<void> {
    this.hold(axis, layer, 0);
    await this.release(quarters, dur * (Math.abs(quarters) > 1 ? 1.5 : 1));
  }

  /** Tries to turn a layer that will not move. */
  async refuse(layer: number, dir: number): Promise<void> {
    await this.tweens.run(0.3, k => this.hold('y', layer, Math.sin(k * Math.PI * 3) * (1 - k) * 0.07 * dir), ease.linear);
    this.spin = null;
    this.dirty = true;
  }

  private inLayer(pos: THREE.Vector3, axis: Axis, layer: number) {
    const at = axis === 'y' ? (this.size - 1) / 2 - layer : layer - (this.size - 1) / 2;
    const v = pos[axis] / this.cell, half = (this.size - 1) / 2;
    return Math.abs(Math.max(-half, Math.min(half, v)) - at) < 0.5;
  }

  private commit(axis: Axis, layer: number, quarters: number) {
    if (!quarters) return;
    tmpMatrix.makeRotationAxis(AXES[axis], quarters * Math.PI / 2);
    // Exact 0 and 1 entries keep positions from drifting over thousands of turns.
    tmpMatrix.elements.forEach((v, i) => { tmpMatrix.elements[i] = Math.round(v); });
    for (const item of [...this.tiles, ...this.cubies]) {
      if (!this.inLayer(item.pos, axis, layer)) continue;
      item.m.premultiply(tmpMatrix);
      item.pos.applyMatrix4(tmpMatrix);
    }
    this.reindex();
  }

  /** Writes instance matrices. Does nothing on frames where the cube has not changed. */
  update() {
    if (!this.dirty) return;
    this.dirty = this.spin !== null;
    const { spin, cell } = this;
    if (spin) spinMatrix.makeRotationAxis(AXES[spin.axis], spin.angle);
    this.cubies.forEach((c, i) => {
      tmpMatrix.copy(c.m);
      if (spin && this.inLayer(c.pos, spin.axis, spin.layer)) tmpMatrix.premultiply(spinMatrix);
      this.bodyMesh.setMatrixAt(i, tmpMatrix);
    });
    const tileSize = cell * 0.9;
    this.tiles.forEach((t, i) => {
      local.makeRotationX(t.flip);
      local.scale(tmpVec.setScalar(tileSize));
      local.setPosition(0, 0, cell * (0.045 + t.lift + t.pop));
      tmpMatrix.multiplyMatrices(t.m, local);
      if (spin && this.inLayer(t.pos, spin.axis, spin.layer)) tmpMatrix.premultiply(spinMatrix);
      this.tileMesh.setMatrixAt(i, tmpMatrix);
    });
    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.tileMesh.instanceMatrix.needsUpdate = true;
  }

  /** Which tile a ray hits, as face, row and column. */
  pick(ray: THREE.Ray): { face: number; row: number; col: number } | null {
    this.group.updateWorldMatrix(true, false);
    localRay.copy(ray).applyMatrix4(tmpMatrix.copy(this.group.matrixWorld).invert());
    const hit = localRay.intersectBox(UNIT_BOX, tmpVec);
    if (!hit) return null;
    let face = 0, best = -Infinity;
    FACES.forEach((f, i) => { const d = f.n.dot(hit); if (d > best) { best = d; face = i; } });
    const grid = (v: number) => Math.max(0, Math.min(this.size - 1, Math.floor((v + 0.5) * this.size)));
    return { face, row: grid(hit.dot(FACES[face].down)), col: grid(hit.dot(FACES[face].right)) };
  }

  /** World position of the left (-1) or right (1) end of a row on a side, for overlay buttons. */
  rowEnd(face: number, row: number, end: number, out = new THREE.Vector3()): THREE.Vector3 {
    const f = FACES[face];
    out.copy(f.n).multiplyScalar(0.5).addScaledVector(f.right, end * 0.5).addScaledVector(f.down, (row + 0.5) * this.cell - 0.5);
    return out.applyMatrix4(this.group.matrixWorld);
  }
}

const AXES: Record<Axis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
const UNIT_BOX = new THREE.Box3(new THREE.Vector3(-0.51, -0.51, -0.51), new THREE.Vector3(0.51, 0.51, 0.51));
const tmpColor = new THREE.Color(), tmpMatrix = new THREE.Matrix4(), spinMatrix = new THREE.Matrix4(), local = new THREE.Matrix4();
const tmpVec = new THREE.Vector3(), localRay = new THREE.Ray();
