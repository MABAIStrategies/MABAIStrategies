// Level definitions: the 54-level campaign, quick play and the daily cube.
import type { Puzzle, Tide } from './engine';
import { CAMPAIGN_GUESSES, QUICK_GUESSES } from './limits';
import { hash, rng, Rng, shuffle } from './rng';
import { CHAPTERS, storyWords } from './story';
import { answers, Band, difficulty, pickAnswers, Size } from './words';

export interface LevelSpec {
  id: string;
  title: string;
  theme: string;
  puzzle: Puzzle;
  /** Finish within this many guesses for the second star. */
  par: number;
  mode: 'campaign' | 'quick' | 'daily';
  level?: number;
  /** Campaign replays use fresh words, which do not belong to the story. */
  story?: boolean;
  quick?: QuickOptions;
}

interface Shape {
  sides: number;
  twists: number;
  hints: number;
  crown?: boolean;
  seeds?: number;
  pinned?: number;
  tide?: number; // guesses between turns
}

// One row per level: sides, twists, hints, then what makes the level special.
const S = (sides: number, twists: number, hints: number, extra: Partial<Shape> = {}): Shape => ({ sides, twists, hints, ...extra });

export const SHAPES: Shape[][] = [
  [S(1, 12, 1), S(1, 11, 1), S(2, 14, 1), S(2, 13, 1), S(2, 12, 1)],
  [S(1, 6, 1), S(1, 6, 1), S(2, 9, 1), S(2, 8, 1), S(2, 8, 1), S(3, 10, 1), S(2, 8, 1, { crown: true })],
  [
    S(1, 4, 1), S(1, 3, 1), S(1, 3, 1, { seeds: 1 }), S(2, 6, 1), S(2, 6, 1, { seeds: 1 }), S(2, 5, 1, { pinned: 1 }),
    S(2, 5, 1, { seeds: 2 }), S(2, 5, 1, { pinned: 1 }), S(2, 5, 1, { seeds: 1, pinned: 1 }), S(3, 8, 1), S(3, 8, 1, { seeds: 1 }),
    S(3, 7, 1, { pinned: 1 }), S(3, 7, 1, { seeds: 2 }), S(2, 5, 1, { crown: true }),
  ],
  [
    S(1, 3, 1), S(2, 5, 1), S(2, 5, 1, { tide: 3 }), S(2, 5, 1, { seeds: 1 }), S(2, 4, 1, { tide: 3 }), S(2, 4, 1, { pinned: 2 }),
    S(2, 4, 1, { tide: 2 }), S(2, 4, 1, { seeds: 1, tide: 3 }), S(3, 7, 1), S(3, 7, 1, { tide: 3 }), S(3, 6, 1, { pinned: 1 }),
    S(3, 6, 1, { tide: 2 }), S(3, 6, 1, { seeds: 1, pinned: 1, tide: 3 }), S(2, 4, 1, { crown: true, tide: 3 }),
  ],
  [
    S(1, 2, 1), S(1, 2, 1, { tide: 3 }), S(1, 2, 0, { pinned: 2 }), S(2, 4, 1), S(2, 4, 1, { tide: 3 }), S(2, 3, 1, { pinned: 2 }),
    S(2, 3, 1, { seeds: 1, tide: 2 }), S(2, 3, 1, { pinned: 2, tide: 3 }), S(2, 3, 0), S(2, 3, 0, { tide: 2 }), S(3, 5, 1),
    S(3, 5, 1, { pinned: 2, tide: 3 }), S(4, 7, 1, { tide: 3 }), S(3, 5, 1, { crown: true, tide: 3 }),
  ],
];

export const LEVEL_COUNT = SHAPES.reduce((n, c) => n + c.length, 0);

/** The second star asks for a couple of guesses to spare. */
export const parFor = (guesses: number, sides: number) => guesses - (sides >= 3 ? 3 : 2);

export function locate(level: number): { chapter: number; index: number } {
  let i = level - 1;
  for (let c = 0; c < SHAPES.length; c++) {
    if (i < SHAPES[c].length) return { chapter: c, index: i };
    i -= SHAPES[c].length;
  }
  throw new Error(`No campaign level ${level}`);
}

export const firstLevel = (chapter: number) => 1 + SHAPES.slice(0, chapter).reduce((n, c) => n + c.length, 0);

/** Deals a chapter's sentence across its levels: easier words first, the finale last. */
export function dealChapter(chapter: number): string[][] {
  const c = CHAPTERS[chapter], shapes = SHAPES[chapter];
  const rand = rng(hash(c.name));
  const rest = shuffle(storyWords(c).filter(w => w !== c.finale), rand).sort((a, b) => difficulty(a) - difficulty(b));
  return shapes.map((shape, i) => {
    const last = i === shapes.length - 1;
    const count = shape.sides + (shape.crown ? 1 : 0) - (last ? 1 : 0);
    const words = shuffle(rest.splice(0, count), rand);
    return last ? [...words, c.finale] : words;
  });
}

function assemble(size: Size, words: string[], shape: Shape, guesses: number, rand: Rng): Puzzle {
  const pool = [...words];
  const crown = shape.crown ? pool.pop()! : null;
  // Two words sit on neighbouring sides, so the player can see both at once.
  const sides: (string | null)[] = [0, 1, 2, 3].map(i => pool[i] ?? null);
  const layers = shuffle([...Array(size).keys()], rand);
  const seedPool = answers(size, 'easy').filter(w => !words.includes(w) && new Set(w).size === size);
  const seeds = Array.from({ length: shape.seeds ?? 0 }, (_, i) => ({
    // Starter words sit on a blank side where there is one, so a twist brings them into play.
    side: sides[(3 - i) % 4] === null ? (3 - i) % 4 : i % pool.length,
    layer: layers[i],
    word: seedPool[Math.floor(rand() * seedPool.length)],
  }));
  const pinned = layers.slice(shape.seeds ?? 0, (shape.seeds ?? 0) + (shape.pinned ?? 0)).sort((a, b) => a - b);
  const tide: Tide | null = shape.tide
    ? { layer: layers[size - 1], every: shape.tide, dir: rand() < 0.5 ? 1 : -1 }
    : null;
  return { size, words: sides, crown, guesses, twists: shape.twists, hints: shape.hints, seeds, pinned, tide };
}

/** A campaign level. Replays (story = false) draw new words of the same difficulty. */
export function campaignLevel(level: number, story = true, seed = level): LevelSpec {
  const { chapter, index } = locate(level);
  const c = CHAPTERS[chapter], shape = SHAPES[chapter][index];
  const rand = rng(hash(`${c.name}:${index}:${story ? 'story' : seed}`));
  const count = shape.sides + (shape.crown ? 1 : 0);
  const words = story ? dealChapter(chapter)[index] : pickAnswers(c.size, 'easy', count, rand);
  const guesses = CAMPAIGN_GUESSES[level - 1];
  return {
    id: `c${level}`, title: `Level ${level}`, theme: c.theme, mode: 'campaign', level, story,
    puzzle: assemble(c.size, words, shape, guesses, rand),
    par: parFor(guesses, shape.sides),
  };
}

export type Pace = 'relaxed' | 'standard' | 'sharp';
export interface QuickOptions { size: Size; sides: 1 | 2 | 3 | 4; pace: Pace; crown: boolean; theme: string }

export const PACES: Record<Pace, { label: string; about: string; band: Band; guesses: number; twists: number; hints: number }> = {
  relaxed: { label: 'Relaxed', about: 'Everyday words, extra guesses and twists, 3 hints', band: 'common', guesses: 2, twists: 1.7, hints: 3 },
  standard: { label: 'Standard', about: 'Familiar words, a fair budget, 1 hint', band: 'easy', guesses: 0, twists: 1, hints: 1 },
  sharp: { label: 'Sharp', about: 'The full dictionary, tight budget, no hints', band: 'full', guesses: -1, twists: 0.75, hints: 0 },
};

/** Standard twist budget. Small cubes have fewer rows, so they need more turning. */
export function twistBudget(size: number, sides: number): number {
  const first: Record<number, number> = { 3: 11, 4: 6, 5: 4, 6: 3, 7: 3 };
  return first[size] + (sides - 1) * (size === 3 ? 3 : 2);
}

const quickGuesses = (size: Size, sides: number, crown: boolean) => QUICK_GUESSES[size][sides - 1] + (crown ? 4 : 0);

export function quickLevel(o: QuickOptions, seed: number): LevelSpec {
  const rand = rng(seed), pace = PACES[o.pace];
  const words = pickAnswers(o.size, pace.band, o.sides + (o.crown ? 1 : 0), rand);
  const guesses = quickGuesses(o.size, o.sides, o.crown) + pace.guesses;
  return {
    id: 'quick', title: 'Quick play', theme: o.theme, mode: 'quick', quick: o,
    puzzle: assemble(o.size, words, { sides: o.sides, crown: o.crown, twists: Math.round(twistBudget(o.size, o.sides) * pace.twists), hints: pace.hints }, guesses, rand),
    par: parFor(guesses, o.sides),
  };
}

/** Local calendar date as YYYY-MM-DD. */
export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dailyLevel(day: string): LevelSpec {
  const rand = rng(hash(`quarter-turn:${day}`));
  const words = pickAnswers(5, 'easy', 4, rand);
  const guesses = quickGuesses(5, 4, false);
  return {
    id: `d${day}`, title: 'Daily cube', theme: 'marble', mode: 'daily',
    puzzle: assemble(5, words, { sides: 4, twists: 9, hints: 1 }, guesses, rand),
    par: parFor(guesses, 4),
  };
}
