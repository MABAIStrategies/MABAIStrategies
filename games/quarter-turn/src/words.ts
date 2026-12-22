// Dictionary: which words are accepted, and how hard each one is to guess.
import raw from './words.data.json';
import type { Rng } from './rng';

export type Size = 3 | 4 | 5 | 6 | 7;
export const SIZES: readonly Size[] = [3, 4, 5, 6, 7];
export type Band = 'common' | 'easy' | 'full';

const data = raw as Record<string, { common: string; easy: string; more: string; guess: string }>;

function split(packed: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < packed.length; i += size) out.push(packed.slice(i, i + size));
  return out;
}

const accepted = new Map<Size, Set<string>>();
function acceptedSet(size: Size): Set<string> {
  let set = accepted.get(size);
  if (!set) {
    const d = data[size];
    set = new Set([d.common, d.easy, d.more, d.guess].flatMap(p => split(p, size)));
    accepted.set(size, set);
  }
  return set;
}

export function isWord(word: string): boolean {
  const size = word.length as Size;
  return SIZES.includes(size) && acceptedSet(size).has(word);
}

const pools = new Map<string, string[]>();
/** Words that may be used as answers. Each band includes the easier ones. */
export function answers(size: Size, band: Band): string[] {
  const key = size + band;
  let pool = pools.get(key);
  if (!pool) {
    const d = data[size];
    pool = split(d.common, size);
    if (band !== 'common') pool.push(...split(d.easy, size));
    if (band === 'full') pool.push(...split(d.more, size));
    pools.set(key, pool);
  }
  return pool;
}

const LETTER_RARITY: Record<string, number> = {
  e: 0, a: 0, r: 0, i: 0.1, o: 0.1, t: 0.1, n: 0.1, s: 0.1, l: 0.2, c: 0.3, u: 0.3, d: 0.3, p: 0.4, m: 0.4,
  h: 0.4, g: 0.5, b: 0.5, f: 0.6, y: 0.5, w: 0.7, k: 0.7, v: 0.8, x: 1.1, z: 1.1, j: 1.2, q: 1.2,
};

/** Rough guessing difficulty: rare letters, repeated letters and uncommon words score higher. */
export function difficulty(word: string): number {
  const size = word.length as Size;
  const letters = [...word];
  const rarity = letters.reduce((sum, c) => sum + LETTER_RARITY[c], 0) / size;
  const repeats = size - new Set(letters).size;
  const tier = answers(size, 'common').includes(word) ? 0 : answers(size, 'easy').includes(word) ? 0.35 : 0.8;
  return rarity + repeats * 0.22 + tier;
}

/** Distinct random answers. */
export function pickAnswers(size: Size, band: Band, count: number, rand: Rng): string[] {
  const pool = answers(size, band);
  const out = new Set<string>();
  while (out.size < count) out.add(pool[Math.floor(rand() * pool.length)]);
  return [...out];
}
