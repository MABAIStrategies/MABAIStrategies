// Rules of Quarter Turn. Pure state and functions: no rendering, no DOM.
//
// The cube is N x N x N and words are N letters long. Its four sides are word
// grids with N rows each, and row r of every side lies in the same layer of the
// cube. Turning a layer carries its rows to the neighbouring sides, where they
// are marked against that side's own word.

export const SIDES = 4;
export type Mark = 0 | 1 | 2; // absent, present, correct
export type Phase = 'sides' | 'crown' | 'won' | 'lost';

export interface Tide { layer: number; every: number; dir: 1 | -1 }

export interface Puzzle {
  size: number;
  /** One entry per side in the order front, right, back, left. null is a blank side. */
  words: (string | null)[];
  /** Optional last word, played on the top face once every side is solved. */
  crown: string | null;
  /** Total guesses allowed, crown included. */
  guesses: number;
  twists: number;
  hints: number;
  /** Words already on the cube at the start. */
  seeds: { side: number; layer: number; word: string }[];
  /** Layers that cannot turn until the first word is solved. */
  pinned: number[];
  /** A layer that turns by itself after every few guesses. */
  tide: Tide | null;
}

export interface SideKnowledge {
  /** Best mark seen for each letter on this side. */
  keys: Record<string, Mark>;
  /** Letters known to be in the right place. */
  known: (string | null)[];
}

export interface GameState {
  puzzle: Puzzle;
  rows: (string | null)[][]; // [side][layer]
  crownRows: string[];
  solvedAt: number[];        // layer that holds the answer, or -1
  fused: boolean[];
  pinned: number[];
  knowledge: SideKnowledge[]; // four sides, then the crown
  twistsLeft: number;
  hintsLeft: number;
  guesses: number;
  twistsUsed: number;
  hintsUsed: number;
  phase: Phase;
}

export type TurnBlock = 'fused' | 'pinned' | 'no-twists' | 'phase';

export function scoreWord(guess: string, answer: string): Mark[] {
  const marks: Mark[] = new Array(guess.length).fill(0);
  const spare: Record<string, number> = {};
  for (let i = 0; i < answer.length; i++) {
    if (guess[i] === answer[i]) marks[i] = 2;
    else spare[answer[i]] = (spare[answer[i]] ?? 0) + 1;
  }
  for (let i = 0; i < guess.length; i++) {
    if (marks[i] !== 2 && spare[guess[i]] > 0) { marks[i] = 1; spare[guess[i]]--; }
  }
  return marks;
}

const mod4 = (n: number) => ((n % SIDES) + SIDES) % SIDES;

export function newGame(puzzle: Puzzle): GameState {
  const n = puzzle.size;
  const s: GameState = {
    puzzle,
    rows: Array.from({ length: SIDES }, () => new Array<string | null>(n).fill(null)),
    crownRows: [],
    solvedAt: puzzle.words.map(() => -1),
    fused: new Array(n).fill(false),
    pinned: [...puzzle.pinned],
    knowledge: Array.from({ length: SIDES + 1 }, () => ({ keys: {}, known: new Array(n).fill(null) })),
    twistsLeft: puzzle.twists,
    hintsLeft: puzzle.hints,
    guesses: 0, twistsUsed: 0, hintsUsed: 0,
    phase: 'sides',
  };
  for (const seed of puzzle.seeds) {
    s.rows[seed.side][seed.layer] = seed.word;
    study(s, seed.side, seed.layer);
  }
  return s;
}

/** Marks for a row as it stands now, or null when the side has no word or the row is empty. */
export function rowMarks(s: GameState, side: number, layer: number): Mark[] | null {
  const row = s.rows[side][layer], word = s.puzzle.words[side];
  return row && word ? scoreWord(row, word) : null;
}

function learn(k: SideKnowledge, guess: string, marks: Mark[]) {
  marks.forEach((m, i) => {
    const c = guess[i];
    if (k.keys[c] === undefined || m > k.keys[c]) k.keys[c] = m;
    if (m === 2) k.known[i] = c;
  });
}

/** Records what a row teaches about the side it sits on. Returns true if it solves that side. */
function study(s: GameState, side: number, layer: number): boolean {
  const marks = rowMarks(s, side, layer);
  if (!marks || s.solvedAt[side] >= 0) return false;
  learn(s.knowledge[side], s.rows[side][layer]!, marks);
  if (marks.some(m => m !== 2)) return false;
  s.solvedAt[side] = layer;
  s.fused[layer] = true;
  s.pinned = [];
  return true;
}

export const isOpen = (s: GameState, side: number) => s.puzzle.words[side] !== null && s.solvedAt[side] < 0;
export const openSides = (s: GameState) => [0, 1, 2, 3].filter(i => isOpen(s, i));
export const firstEmpty = (s: GameState, side: number) => s.rows[side].indexOf(null);

export function turnBlock(s: GameState, layer: number): TurnBlock | null {
  if (s.phase !== 'sides') return 'phase';
  if (s.fused[layer]) return 'fused';
  if (s.pinned.includes(layer)) return 'pinned';
  if (s.twistsLeft <= 0) return 'no-twists';
  return null;
}

function carry(s: GameState, layer: number, dir: 1 | -1) {
  const old = s.rows.map(r => r[layer]);
  for (let side = 0; side < SIDES; side++) s.rows[mod4(side + dir)][layer] = old[side];
}

function studyLayer(s: GameState, layer: number): number[] {
  const solved: number[] = [];
  for (let side = 0; side < SIDES; side++) if (study(s, side, layer)) solved.push(side);
  return solved;
}

export interface TurnResult { solved: number[] }

/** Turns a layer. quarters > 0 carries front to right; each quarter costs one twist. */
export function turn(s: GameState, layer: number, quarters: number): TurnResult | null {
  const q = Math.abs(quarters);
  if (q === 0 || turnBlock(s, layer) || q > s.twistsLeft) return null;
  const dir = quarters > 0 ? 1 : -1;
  for (let i = 0; i < q; i++) carry(s, layer, dir);
  s.twistsLeft -= q;
  s.twistsUsed += q;
  const solved = studyLayer(s, layer);
  settle(s);
  return { solved };
}

export interface GuessResult {
  layer: number;
  marks: Mark[];
  solved: boolean;
  /** The tide turned after this guess, and these sides were solved by it. */
  tide: { layer: number; dir: 1 | -1; solved: number[] } | null;
}

/** Places a guess on an empty row. Dictionary checks belong to the caller. */
export function guess(s: GameState, side: number, layer: number, word: string): GuessResult | null {
  if (s.phase !== 'sides' || guessesLeft(s) <= 0 || !isOpen(s, side) || s.rows[side][layer] !== null || word.length !== s.puzzle.size) return null;
  s.rows[side][layer] = word;
  s.guesses++;
  const marks = rowMarks(s, side, layer)!;
  const solved = study(s, side, layer);
  const result: GuessResult = { layer, marks, solved, tide: null };
  const tide = s.puzzle.tide;
  if (tide && s.guesses % tide.every === 0 && !s.fused[tide.layer] && openSides(s).length) {
    carry(s, tide.layer, tide.dir);
    result.tide = { layer: tide.layer, dir: tide.dir, solved: studyLayer(s, tide.layer) };
  }
  settle(s);
  return result;
}

/** Guesses left before the tide turns, or null when there is no active tide. */
export function tideIn(s: GameState): number | null {
  const t = s.puzzle.tide;
  if (!t || s.fused[t.layer] || s.phase !== 'sides') return null;
  return t.every - (s.guesses % t.every);
}

export function guessCrown(s: GameState, word: string): Mark[] | null {
  if (s.phase !== 'crown' || word.length !== s.puzzle.size) return null;
  const answer = s.puzzle.crown!;
  const marks = scoreWord(word, answer);
  s.crownRows.push(word);
  s.guesses++;
  learn(s.knowledge[SIDES], word, marks);
  if (word === answer) s.phase = 'won';
  else if (s.crownRows.length >= s.puzzle.size || guessesLeft(s) <= 0) s.phase = 'lost';
  return marks;
}

/** Reveals one letter of a side (or the crown, side 4) that is not yet placed. */
export function hint(s: GameState, side: number, rand: () => number = Math.random): { index: number; letter: string } | null {
  if (s.hintsLeft <= 0) return null;
  const answer = side === SIDES ? (s.phase === 'crown' ? s.puzzle.crown : null) : (isOpen(s, side) ? s.puzzle.words[side] : null);
  if (!answer) return null;
  const k = s.knowledge[side];
  const missing = k.known.flatMap((c, i) => (c ? [] : [i]));
  if (missing.length <= 1) return null; // never hand over the whole word
  const index = missing[Math.floor(rand() * missing.length)];
  const letter = answer[index];
  k.known[index] = letter;
  k.keys[letter] = 2;
  s.hintsLeft--;
  s.hintsUsed++;
  return { index, letter };
}

/** Can this side still get a fresh row, or its answer, with the twists that are left? */
function canContinue(s: GameState, side: number): boolean {
  if (firstEmpty(s, side) >= 0) return true;
  for (let layer = 0; layer < s.puzzle.size; layer++) {
    if (turnBlock(s, layer)) continue;
    for (const q of [1, -1, 2]) {
      if (Math.abs(q) > s.twistsLeft) continue;
      const arriving = s.rows[mod4(side - q)][layer];
      if (arriving === null || arriving === s.puzzle.words[side]) return true;
    }
  }
  return false;
}

/** With no guesses left, the last words must already be on the cube within reach of a twist. */
function canFinishByTurning(s: GameState, open: number[]): boolean {
  if (s.puzzle.crown) return false;
  return open.every(side => s.rows.some((rows, from) => rows.some((word, layer) => {
    if (word !== s.puzzle.words[side] || turnBlock(s, layer)) return false;
    const away = mod4(side - from);
    return Math.min(away, SIDES - away) <= s.twistsLeft;
  })));
}

function settle(s: GameState) {
  const open = openSides(s);
  if (!open.length && s.puzzle.crown && s.puzzle.size <= 4) {
    // Short crowns have few rows, so the first letter comes free.
    s.knowledge[SIDES].known[0] = s.puzzle.crown[0];
    s.knowledge[SIDES].keys[s.puzzle.crown[0]] = 2;
  }
  if (!open.length) { s.phase = !s.puzzle.crown ? 'won' : guessesLeft(s) > 0 ? 'crown' : 'lost'; return; }
  if (guessesLeft(s) <= 0 && !canFinishByTurning(s, open)) { s.phase = 'lost'; return; }
  const alive = open.filter(side => canContinue(s, side));
  if (alive.length === open.length) return;
  // A stuck side can still be rescued by the tide, or by a pinned layer coming free,
  // but only while some other side is able to play on.
  const tide = s.puzzle.tide;
  const rescue = s.pinned.length > 0 && s.twistsLeft > 0 || (tide !== null && !s.fused[tide.layer]);
  if (!alive.length || !rescue) s.phase = 'lost';
}

/** Letters of solved sides that also appear in the crown word: [side, letter index]. */
export function gildedLetters(puzzle: Puzzle): [number, number][] {
  if (!puzzle.crown) return [];
  const spare = [...puzzle.crown];
  const out: [number, number][] = [];
  puzzle.words.forEach((w, side) => {
    if (!w) return;
    for (let i = 0; i < w.length; i++) {
      const at = spare.indexOf(w[i]);
      if (at >= 0) { spare.splice(at, 1); out.push([side, i]); break; }
    }
  });
  return out;
}

export const guessesLeft = (s: GameState) => s.puzzle.guesses - s.guesses;
export const sidesInPlay = (p: Puzzle) => p.words.filter(Boolean).length;
