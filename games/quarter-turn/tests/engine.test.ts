import { describe, expect, it } from 'vitest';
import {
  firstEmpty, gildedLetters, guess, guessCrown, guessesLeft, hint, newGame, Puzzle, rowMarks, scoreWord, SIDES, tideIn, turn, turnBlock,
} from '../src/engine';

const puzzle = (p: Partial<Puzzle> = {}): Puzzle => ({
  size: 5, words: ['crane', 'plumb', null, null], crown: null, guesses: 12, twists: 6, hints: 1, seeds: [], pinned: [], tide: null, ...p,
});

describe('marking', () => {
  it('marks places, letters and misses', () => expect(scoreWord('caner', 'crane')).toEqual([2, 1, 1, 1, 1]));
  it('counts repeated letters once each', () => {
    expect(scoreWord('eerie', 'crane')).toEqual([0, 0, 1, 0, 2]);
    expect(scoreWord('allay', 'plumb')).toEqual([0, 2, 0, 0, 0]);
  });
});

describe('turning', () => {
  it('carries front to right, and re-marks for the new side', () => {
    const s = newGame(puzzle());
    guess(s, 0, 0, 'plume');
    expect(rowMarks(s, 0, 0)).toEqual([0, 0, 0, 0, 2]);
    turn(s, 0, 1);
    expect(s.rows[0][0]).toBeNull();
    expect(rowMarks(s, 1, 0)).toEqual([2, 2, 2, 2, 0]);
    expect(s.knowledge[1].known).toEqual(['p', 'l', 'u', 'm', null]);
    expect(s.guesses).toBe(1);
    expect(s.twistsLeft).toBe(5);
  });
  it('is undone by the opposite turn, and four quarters come home', () => {
    const s = newGame(puzzle({ twists: 9 }));
    guess(s, 0, 2, 'moist');
    const before = JSON.stringify(s.rows);
    turn(s, 2, 1); turn(s, 2, -1);
    expect(JSON.stringify(s.rows)).toBe(before);
    for (let i = 0; i < SIDES; i++) turn(s, 2, 1);
    expect(JSON.stringify(s.rows)).toBe(before);
  });
  it('solves a side when its answer is turned onto it, and locks the layer', () => {
    const s = newGame(puzzle());
    guess(s, 0, 1, 'plumb');
    expect(turn(s, 1, 1)!.solved).toEqual([1]);
    expect(turnBlock(s, 1)).toBe('fused');
    expect(turn(s, 1, 1)).toBeNull();
  });
  it('charges one twist a quarter and refuses more than are left', () => {
    const s = newGame(puzzle({ twists: 1 }));
    expect(turn(s, 0, 2)).toBeNull();
    turn(s, 0, 1);
    expect(turnBlock(s, 0)).toBe('no-twists');
  });
  it('frees pinned layers after the first solved word', () => {
    const s = newGame(puzzle({ pinned: [3] }));
    expect(turnBlock(s, 3)).toBe('pinned');
    guess(s, 0, 0, 'crane');
    expect(turnBlock(s, 3)).toBeNull();
  });
  it('moves the tide layer by itself, for free', () => {
    const s = newGame(puzzle({ tide: { layer: 4, every: 2, dir: 1 } }));
    guess(s, 0, 4, 'moist');
    expect(tideIn(s)).toBe(1);
    expect(guess(s, 0, 0, 'plate')!.tide).toMatchObject({ layer: 4, dir: 1 });
    expect(s.rows[1][4]).toBe('moist');
    expect(s.twistsLeft).toBe(6);
  });
});

describe('ending', () => {
  it('wins once every side is solved', () => {
    const s = newGame(puzzle());
    guess(s, 0, 0, 'crane'); expect(s.phase).toBe('sides');
    guess(s, 1, 1, 'plumb'); expect(s.phase).toBe('won');
  });
  it('loses when guesses run out', () => {
    const s = newGame(puzzle({ guesses: 1 }));
    guess(s, 0, 0, 'moist');
    expect(s.phase).toBe('lost');
  });
  it('stays alive on the last guess if a twist can still finish it', () => {
    const s = newGame(puzzle({ words: ['crane', null, null, null], guesses: 1 }));
    s.rows[3][2] = 'crane';
    guess(s, 0, 0, 'moist');
    expect(s.phase).toBe('sides');
    expect(guessesLeft(s)).toBe(0);
    turn(s, 2, 1);
    expect(s.phase).toBe('won');
  });
  it('loses when a full side has no twists left', () => {
    const s = newGame(puzzle({ size: 3, words: ['key', null, null, null], twists: 0 }));
    for (const w of ['cat', 'dog', 'sun']) guess(s, 0, firstEmpty(s, 0), w);
    expect(s.phase).toBe('lost');
  });
  it('opens the crown after the sides, with gilded letters from the solved words', () => {
    const p = puzzle({ words: ['crane', null, null, null], crown: 'plate' }), s = newGame(p);
    for (const [side, i] of gildedLetters(p)) expect(p.crown).toContain(p.words[side]![i]);
    guess(s, 0, 0, 'crane');
    expect(s.phase).toBe('crown');
    guessCrown(s, 'plate');
    expect(s.phase).toBe('won');
  });
});

it('never gives away the last letter as a hint', () => {
  const s = newGame(puzzle({ hints: 9 }));
  for (let i = 0; i < 9; i++) hint(s, 0);
  expect(s.knowledge[0].known.filter(Boolean)).toHaveLength(4);
});
