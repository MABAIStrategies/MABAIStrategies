// One texture holding every glyph the cube can show: A-Z, a blank, and 1-54 for the level cube.
// Red is the crisp letter. Green is the same letter softened, used as the engraving's height.
import * as THREE from 'three';

export const GRID = 9;
export const BLANK = 26;
export const letterGlyph = (c: string) => c.toUpperCase().charCodeAt(0) - 65;
export const numberGlyph = (n: number) => 26 + n;

export function buildAtlas(size: number, anisotropy: number): THREE.CanvasTexture {
  const cell = size / GRID;
  const layer = (blur: number) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    if (blur) { g.shadowColor = '#fff'; g.shadowBlur = blur; }
    for (let i = 0; i < GRID * GRID; i++) {
      if (i === BLANK) continue;
      const text = i < BLANK ? String.fromCharCode(65 + i) : String(i - BLANK);
      const px = cell * (i < BLANK ? 0.76 : 0.52);
      g.font = `700 ${px}px "Barlow", "Arial Narrow", sans-serif`;
      const m = g.measureText(text);
      const x = ((i % GRID) + 0.5) * cell;
      const y = (Math.floor(i / GRID) + 0.5) * cell + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      g.fillText(text, x, y);
    }
    return g.getImageData(0, 0, size, size);
  };
  const crisp = layer(0), soft = layer(cell * 0.05);
  for (let i = 0; i < crisp.data.length; i += 4) {
    crisp.data[i + 1] = (crisp.data[i] + soft.data[i]) / 2;
    crisp.data[i + 2] = 0;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d')!.putImageData(crisp, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}
