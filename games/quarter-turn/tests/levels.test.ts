import { describe, expect, it } from 'vitest';
import { newGame } from '../src/engine';
import { campaignLevel, dailyLevel, dealChapter, LEVEL_COUNT, locate, PACES, Pace, quickLevel, SHAPES } from '../src/levels';
import { CHAPTERS, storyWords } from '../src/story';
import { isWord, SIZES } from '../src/words';

it('has one level for each sticker of a 3x3x3 cube', () => expect(LEVEL_COUNT).toBe(54));

describe.each(CHAPTERS.map((c, i) => [i + 1, c] as const))('chapter %i', (n, c) => {
  const words = storyWords(c), dealt = dealChapter(n - 1);
  it('uses each word of its text exactly once', () => expect(dealt.flat().sort()).toEqual([...words].sort()));
  it('fills every slot', () => dealt.forEach((d, i) => expect(d).toHaveLength(SHAPES[n - 1][i].sides + (SHAPES[n - 1][i].crown ? 1 : 0))));
  it('has no repeated words', () => expect(new Set(words).size).toBe(words.length));
  it('only uses accepted words of the right length', () => {
    expect(words.filter(w => w.length !== c.size)).toEqual([]);
    expect(words.filter(w => !isWord(w))).toEqual([]);
  });
  it('is dealt out of order', () => expect(dealt.flat()).not.toEqual(words));
});

it('builds every campaign level, for the story and for replays', () => {
  for (let l = 1; l <= LEVEL_COUNT; l++) for (const story of [true, false]) {
    const { puzzle, par } = campaignLevel(l, story, 7), shape = SHAPES[locate(l).chapter][locate(l).index];
    expect(puzzle.words.filter(Boolean)).toHaveLength(shape.sides);
    expect(puzzle.words[0]).not.toBeNull();
    expect(!!puzzle.crown).toBe(!!shape.crown);
    expect(par).toBeGreaterThanOrEqual(shape.sides);
    expect(puzzle.pinned.length).toBeLessThan(puzzle.size);
    for (const s of puzzle.seeds) { expect(isWord(s.word)).toBe(true); expect(puzzle.words).not.toContain(s.word); }
    expect(newGame(puzzle).phase).toBe('sides');
  }
});

it('gives everyone the same daily cube, and a new one each day', () => {
  expect(dailyLevel('2030-05-01')).toEqual(dailyLevel('2030-05-01'));
  expect(dailyLevel('2030-05-01').puzzle.words).not.toEqual(dailyLevel('2030-05-02').puzzle.words);
});

it('builds every quick play combination', () => {
  for (const size of SIZES) for (const sides of [1, 2, 3, 4] as const) for (const pace of Object.keys(PACES) as Pace[]) for (const crown of [true, false]) {
    const { puzzle, par } = quickLevel({ size, sides, pace, crown, theme: 'maple' }, 3);
    expect(puzzle.guesses).toBeGreaterThanOrEqual(sides + (crown ? 1 : 0));
    expect(par).toBeGreaterThan(0);
    expect(new Set([...puzzle.words.filter(Boolean), ...(crown ? [puzzle.crown] : [])]).size).toBe(sides + (crown ? 1 : 0));
  }
});
