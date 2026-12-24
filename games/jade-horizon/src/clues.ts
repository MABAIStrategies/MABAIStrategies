// Clues: help that teaches instead of telling. Each press escalates:
//   1. a strategic read of the position, 2. a riddle about the tile and where it sits,
//   3. a pool of lantern light over the area. It never names or highlights the exact pair.
import { Board, bestMove, TileData } from './engine';
import type { Rng } from './rng';

export interface Clue { text: string; level: number; glow?: number[] }
export interface ClueView { screenOf(id: number): { x: number; y: number } | null }

const pick = <T>(arr: T[], rng: Rng) => arr[Math.floor(rng() * arr.length)];
const NUM_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const CJK_NUMS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** Riddles name a tile without naming it. Several per tile so repeats stay fresh. */
function riddle(face: number, rng: Rng): string {
  if (face < 9) {
    const n = face + 1;
    const byN: Record<number, string[]> = {
      1: ['a single coin as wide as a full moon', 'one great coin with a red heart'],
      2: ['two coins stacked like a pair of eyes', 'two coins, one green, one blue, one above the other'],
      3: ['three coins rolling down a hill on the diagonal', 'three coins in a slanting line'],
      4: ['four coins guarding four corners', 'four coins in a square, two green and two blue'],
      5: ['four coins keeping watch around a red one', 'five coins, one of them in the middle like a dice face'],
      6: ['six coins in two tidy columns', 'six coins: a green pair on top, four red below'],
      7: ['seven coins, three climbing a slope and four resting', 'seven coins, three on a diagonal and four in a block'],
      8: ['eight blue coins in two tall columns', 'eight coins standing in two rows of four'],
      9: ['nine coins in a perfect three-by-three', 'nine coins: green, red and blue rows'],
    };
    return pick(byN[n], rng);
  }
  if (face < 18) {
    const n = face - 8;
    if (n === 1) return pick(['a bird that forgot it was supposed to be bamboo', 'the only bamboo with feathers'], rng);
    return pick([
      `${NUM_WORDS[n - 1]} stalks of bamboo`,
      `a little bamboo grove of ${NUM_WORDS[n - 1]}`,
      `bamboo, counted ${NUM_WORDS[n - 1]} times`,
    ], rng);
  }
  if (face < 27) {
    const n = face - 17;
    return pick([
      `ten-thousand counted ${NUM_WORDS[n - 1]} times (${CJK_NUMS[n - 1]}萬)`,
      `the character for ${NUM_WORDS[n - 1]} sitting on top of 萬`,
      `a red 萬 with ${CJK_NUMS[n - 1]} above it`,
    ], rng);
  }
  if (face < 31) {
    return [
      pick(['the wind from where the sun rises (東)', 'the East Wind, the first breath of the morning'], rng),
      pick(['the warm wind from the south (南)', 'the South Wind, the wind of summer'], rng),
      pick(['the wind that follows the sunset (西)', 'the West Wind, the wind of evening'], rng),
      pick(['the cold wind from the north (北)', 'the North Wind, the wind of winter'], rng),
    ][face - 27];
  }
  if (face === 31) return pick(['the red dragon, 中, the character for "middle"', 'a red 中 standing tall'], rng);
  if (face === 32) return pick(['the green dragon, 發, "prosperity", and prosperity loves company', 'a green 發, the luck character'], rng);
  if (face === 33) return pick(['the white dragon: an empty blue frame waiting to be filled', 'a tile that looks blank except for a blue frame'], rng);
  if (face < 38) return pick(['a flower; any two flowers bloom together, even if they differ', 'plum, orchid, chrysanthemum or bamboo: any two flowers make a pair'], rng);
  return pick(['a season; any two seasons can shake hands, even spring and winter', 'spring, summer, autumn or winter: any two seasons pair up'], rng);
}

function groupName(t: TileData): string {
  const f = t.face;
  if (f < 9) return `${NUM_WORDS[f]}-coin tiles`;
  if (f < 18) return `${NUM_WORDS[f - 9]}-bamboo tiles`;
  if (f < 27) return `${CJK_NUMS[f - 18]}萬 tiles`;
  if (f < 31) return ['East', 'South', 'West', 'North'][f - 27] + ' Winds';
  if (f < 34) return ['Red', 'Green', 'White'][f - 31] + ' Dragons';
  if (f < 38) return 'flowers';
  return 'seasons';
}

/** Describes where on screen a tile sits, relative to the whole board. */
function regionOf(board: Board, view: ClueView, id: number): string {
  const pts = board.tiles.filter(t => !t.removed).map(t => view.screenOf(t.id)).filter(Boolean) as { x: number; y: number }[];
  const me = view.screenOf(id);
  if (!me || !pts.length) return 'somewhere on the board';
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const u = (me.x - minX) / Math.max(1, maxX - minX), v = (me.y - minY) / Math.max(1, maxY - minY);
  const h = u < 0.34 ? 'left' : u > 0.66 ? 'right' : '';
  const vv = v < 0.34 ? 'top' : v > 0.66 ? 'bottom' : '';
  if (!h && !vv) return 'the heart of the board';
  if (!vv) return `the ${h} side of the board`;
  if (!h) return `the ${vv} edge of the board`;
  return `the ${vv}-${h} corner`;
}

function layerOf(board: Board, id: number): string {
  const maxZ = Math.max(...board.tiles.filter(t => !t.removed).map(t => t.pos.z));
  const z = board.tiles[id].pos.z;
  if (maxZ > 0 && z === maxZ) return 'right on top of the stack';
  if (z > 0) return 'on a raised layer';
  return 'down on the felt';
}

/** Tiles that become free once the pair is gone. */
function freedBy(board: Board, a: number, b: number): number {
  const before = board.freeMap();
  board.tiles[a].removed = true; board.tiles[b].removed = true;
  const after = board.freeMap();
  board.tiles[a].removed = false; board.tiles[b].removed = false;
  let n = 0;
  for (let i = 0; i < after.length; i++) if (after[i] && !before[i] && i !== a && i !== b) n++;
  return n;
}

export function makeClue(board: Board, view: ClueView, level: number, rng: Rng, ctx: { goldObjective: boolean }): Clue {
  const move = bestMove(board, 1500);
  if (!move) return { level, text: 'Nothing on the board can pair up right now. That is exactly what a shuffle is for.' };
  const [a, b] = move;
  const ta = board.tiles[a];
  const region = regionOf(board, view, a);
  const layer = layerOf(board, a);

  if (level >= 2) {
    return { level: 2, glow: [a, b], text: pick([
      'Warmer… the pair you want is somewhere inside the lantern light.',
      'I have set a lantern down nearby. Look in its glow, not past it.',
      'Follow the light on the felt. Your pair is close to it.',
    ], rng) };
  }

  if (level === 1) {
    const r = riddle(ta.face, rng);
    return { level: 1, text: pick([
      `Over on ${region}, ${layer}: look for ${r}.`,
      `Two of ${r} are waiting to meet. One of them is on ${region}.`,
      `Find ${r}. Start your search on ${region}.`,
    ], rng) };
  }

  // Level 0: a read of the position. Teach the idea that makes this move good.
  const free = board.freeMap();
  const sameFree = board.tiles.filter(t => !t.removed && free[t.id] && t.group === ta.group && board.isSelectable(t.id, free));
  const freed = freedBy(board, a, b);
  const urgentBomb = board.tiles.some(t => !t.removed && t.bomb > 0 && t.bomb <= 5);
  const goldLeft = board.tiles.some(t => !t.removed && t.gold);
  const options: string[] = [];
  if (urgentBomb) options.push('A fuse is burning down, and every match shortens it. Spend your next moves on or near the bomb: pair it with its twin, and dig if it is pinned.');
  if (sameFree.length >= 3) options.push(`${sameFree.length} ${groupName(ta)} are free, but only two can leave together. Take the pair that is pinning other tiles, and keep the loose one for later.`);
  if (ctx.goldObjective && goldLeft) options.push(`The gold is buried. Count what lies on top of it, and spend your moves taking that cover away. Start near ${region}.`);
  if (ta.pos.z > 0 && freed >= 2) options.push(`Work from the top down. Something ${layer} is holding ${freed} tiles underneath it.`);
  if (freed >= 3) options.push(`One pair is a keystone: clearing it frees ${freed} tiles at once. Look toward ${region}.`);
  if (freed === 0) options.push('No pair opens anything new right now, so this is a moment to tidy up: clear a pair that only blocks itself, and save the ones guarding other tiles.');
  options.push(`Before you match, ask what each pair would free. The most useful pair right now opens up ${region}.`);
  options.push('Rows come apart from their ends. A tile with one free side is a door, so look for the door nearest the crowded part of the board.');
  return { level: 0, text: options[0] === options[options.length - 2] ? pick(options.slice(-2), rng) : options[0] };
}
