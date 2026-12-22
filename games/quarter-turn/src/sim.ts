// Headless player used to tune difficulty. It only sees what a person would see.
import { firstEmpty, GameState, gildedLetters, guess, guessesLeft, guessCrown, hint, Mark, newGame, openSides, Puzzle, scoreWord, SIDES, turn, turnBlock } from './engine';
import type { Rng } from './rng';
import { answers, Size } from './words';

type Clue = { word: string; marks: Mark[] };
const same = (a: Mark[], b: Mark[]) => a.every((m, i) => m === b[i]);

/** Everything this side has ever shown the player. */
class Memory {
  clues: Map<string, Clue>[] = Array.from({ length: SIDES + 1 }, () => new Map());
  note(s: GameState) {
    for (let side = 0; side < SIDES; side++) {
      const answer = s.puzzle.words[side];
      if (!answer) continue;
      for (const word of s.rows[side]) if (word) this.clues[side].set(word, { word, marks: scoreWord(word, answer) });
    }
    if (s.puzzle.crown) for (const word of s.crownRows) this.clues[SIDES].set(word, { word, marks: scoreWord(word, s.puzzle.crown) });
  }
  private lists: { list: string[]; used: number }[] = [];
  /** Words that still fit every clue. Clues only accumulate, so each call narrows the last list. */
  candidates(side: number, pool: string[], known: (string | null)[]): string[] {
    const entry = this.lists[side] ??= { list: pool, used: 0 };
    const fresh = [...this.clues[side].values()].slice(entry.used);
    entry.used += fresh.length;
    entry.list = entry.list.filter(w => known.every((c, i) => !c || w[i] === c) && fresh.every(c => same(scoreWord(c.word, w), c.marks)));
    return entry.list;
  }
}

/** Picks a likely word: letters shared with many candidates. skill 0 picks at random. */
function choose(cands: string[], skill: number, rand: Rng): string {
  if (cands.length < 3 || rand() > skill) return cands[Math.floor(rand() * cands.length)];
  const freq: Record<string, number> = {};
  for (const w of cands) for (const c of new Set(w)) freq[c] = (freq[c] ?? 0) + 1;
  let best = cands[0], top = -1;
  for (let i = 0; i < 40; i++) {
    const w = cands[Math.floor(rand() * cands.length)];
    const score = [...new Set(w)].reduce((n, c) => n + freq[c], 0);
    if (score > top) { top = score; best = w; }
  }
  return best;
}

export interface SimResult { won: boolean; guesses: number; twists: number }

export function simulate(puzzle: Puzzle, skill: number, rand: Rng): SimResult {
  const s = newGame(puzzle), mem = new Memory();
  // People do not know the answer list. The full pool plus the answers stands in for "words I can think of".
  const pool = [...new Set([...answers(puzzle.size as Size, 'full'), ...puzzle.words.filter((w): w is string => !!w), ...(puzzle.crown ? [puzzle.crown] : [])])];
  const gilded = gildedLetters(puzzle).map(([side, i]) => puzzle.words[side]![i]);
  const crownPool = pool.filter(w => gilded.every(c => w.includes(c)));
  mem.note(s);
  for (let step = 0; step < 200 && (s.phase === 'sides' || s.phase === 'crown'); step++) {
    if (s.phase === 'crown') {
      const c = mem.candidates(SIDES, crownPool, s.knowledge[SIDES].known);
      guessCrown(s, choose(c, skill, rand));
      mem.note(s);
      continue;
    }
    const open = openSides(s).map(side => ({ side, c: mem.candidates(side, pool, s.knowledge[side].known) })).sort((a, b) => a.c.length - b.c.length);
    // Share rows other sides have not seen while twists are plentiful and the words are still wide open.
    const spareTwists = s.twistsLeft - open.filter(o => firstEmpty(s, o.side) < 0).length;
    if (rand() < skill && spareTwists > 1) {
      const wide = open.find(o => o.c.length > 6);
      const move = wide && findShare(s, wide.side, mem);
      if (move) { turn(s, move[0], move[1]); mem.note(s); continue; }
    }
    const target = open.find(o => firstEmpty(s, o.side) >= 0);
    if (target && guessesLeft(s) > 0) {
      if (s.hintsLeft && target.c.length > 3 && s.rows[target.side].filter(r => r === null).length === 1) hint(s, target.side, rand);
      const c = mem.candidates(target.side, pool, s.knowledge[target.side].known);
      guess(s, target.side, firstEmpty(s, target.side), choose(c, skill, rand));
    } else {
      const move = findRoom(s, open[0].side);
      if (!move || !turn(s, move[0], move[1])) break;
    }
    mem.note(s);
  }
  return { won: s.phase === 'won', guesses: s.guesses, twists: s.twistsUsed };
}

function findShare(s: GameState, side: number, mem: Memory): [number, number] | null {
  for (let layer = 0; layer < s.puzzle.size; layer++) {
    if (turnBlock(s, layer)) continue;
    for (const q of [1, -1]) {
      const word = s.rows[(side - q + 4) % 4][layer];
      if (word && !mem.clues[side].has(word)) return [layer, q];
    }
  }
  return null;
}

function findRoom(s: GameState, side: number): [number, number] | null {
  for (const q of [1, -1, 2]) for (let layer = 0; layer < s.puzzle.size; layer++) {
    if (turnBlock(s, layer) || Math.abs(q) > s.twistsLeft) continue;
    if (s.rows[(side - q + 4) % 4][layer] === null) return [layer, q];
  }
  return null;
}
