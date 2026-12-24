// The five chapters. Every campaign answer comes from these sentences: a chapter
// only uses words of its own length, dealt out of order across its levels.
// The game never says so. SPOILERS: this file is the whole story.
import type { Size } from './words';

export interface Chapter {
  size: Size;
  name: string;
  theme: string;
  intro: string;
  text: string;
  /** Word saved for the chapter's last level. */
  finale: string;
}

export const CHAPTERS: Chapter[] = [
  {
    size: 3, name: 'The Workbench', theme: 'maple', finale: 'key',
    intro: 'Three letters, three rows. Turn a layer when you run out of room.',
    text: 'One day the old man hid his key.',
  },
  {
    size: 4, name: 'The Kiln Room', theme: 'porcelain', finale: 'cube',
    intro: 'Several sides carry a word now. One guess can serve them all.',
    text: 'Time went past. Then your hand made this dark cube turn over once more.',
  },
  {
    size: 5, name: 'The Shoreline', theme: 'seaglass', finale: 'yours',
    intro: 'Some layers arrive with words on them. Some are pinned shut.',
    text: 'Small brass teeth began again below. Light found every inner stair. These dusty glass walls shone. Their quiet voice spoke. Enter, child. Other hands could never reach where yours might.',
  },
  {
    size: 6, name: 'The Machine Shop', theme: 'steel', finale: 'opened',
    intro: 'The machine has started. Watch the layer that turns by itself.',
    text: 'Hidden behind copper, twenty yellow papers waited. Please listen, little sprout. Father cannot follow across winter waters. Should storms gather, repeat simple things. Gently rotate broken pieces. Colors always settle. Silver hinges opened.',
  },
  {
    size: 7, name: 'The Night Field', theme: 'meteorite', finale: 'welcome',
    intro: 'Seven letters, seven layers, and very few twists.',
    text: 'Beneath crimson leather nestled another message. Through seventy winters, someone learned silence. Tonight patient fingers restore harmony. Nothing beloved remains missing forever. Perhaps whoever unlocks puzzles already carries answers. Welcome, darling.',
  },
];

export const storyWords = (c: Chapter): string[] => c.text.toLowerCase().match(/[a-z]+/g)!;

/** Slots where a sentence ends, so the word tray can break its lines there. */
export function sentenceEnds(c: Chapter): number[] {
  let n = 0;
  return c.text.split(/(?<=\.)\s+/).map(sentence => (n += sentence.match(/[A-Za-z]+/g)!.length));
}
