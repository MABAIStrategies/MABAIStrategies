// Player profile and mid-game autosave. Uses localStorage, or memory when that is unavailable.
import type { GameState } from './engine';
import type { LevelSpec, QuickOptions } from './levels';
import type { Quality } from './device';

export interface Settings { sound: boolean; music: boolean; contrast: boolean; motion: boolean; ghosts: boolean; quality: Quality }
export interface DayResult { won: boolean; guesses: number; twists: number }

export interface Profile {
  version: 1;
  stars: Record<string, number>;
  /** Story words in the order found, by chapter. */
  found: Record<string, string[]>;
  /** How the player has arranged each chapter's words. */
  trays: Record<string, (string | null)[]>;
  /** Chapters whose words have been put in order. */
  read: Record<string, boolean>;
  tips: Record<string, boolean>;
  days: Record<string, DayResult>;
  stats: { played: number; won: number; streak: number; best: number; guesses: number; twists: number };
  settings: Settings;
  quick: QuickOptions;
  theme: string;
}

export interface Snapshot { version: 1; spec: LevelSpec; state: GameState; side: number }

const PROFILE = 'quarterTurn.profile.v1', AUTO = 'quarterTurn.auto.v1';
const memory: Record<string, string> = {};

function read(key: string): string | null {
  try { return localStorage.getItem(key) ?? memory[key] ?? null; } catch { return memory[key] ?? null; }
}
function write(key: string, value: string) {
  memory[key] = value;
  try { localStorage.setItem(key, value); } catch { /* private mode or full: memory still has it */ }
}
function erase(key: string) {
  delete memory[key];
  try { localStorage.removeItem(key); } catch { /* nothing stored */ }
}

export function newProfile(): Profile {
  return {
    version: 1, stars: {}, found: {}, trays: {}, read: {}, tips: {}, days: {},
    stats: { played: 0, won: 0, streak: 0, best: 0, guesses: 0, twists: 0 },
    settings: { sound: true, music: true, contrast: false, motion: true, ghosts: true, quality: 'auto' },
    quick: { size: 5, sides: 2, pace: 'standard', crown: false, theme: 'maple' },
    theme: 'maple',
  };
}

export function loadProfile(): Profile {
  const base = newProfile(), raw = read(PROFILE);
  if (!raw) return base;
  try {
    const saved = JSON.parse(raw) as Partial<Profile>;
    if (saved.version !== 1) return base;
    return {
      ...base, ...saved,
      stats: { ...base.stats, ...saved.stats }, settings: { ...base.settings, ...saved.settings }, quick: { ...base.quick, ...saved.quick },
    };
  } catch (e) {
    console.warn('Saved profile could not be read; starting fresh.', e);
    return base;
  }
}

export const saveProfile = (p: Profile) => write(PROFILE, JSON.stringify(p));
export const saveGame = (s: Snapshot) => write(AUTO, JSON.stringify(s));
export const clearGame = () => erase(AUTO);

export function loadGame(): Snapshot | null {
  const raw = read(AUTO);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Snapshot;
    return s.version === 1 && s.spec?.puzzle && Array.isArray(s.state?.rows) ? s : null;
  } catch { return null; }
}

export function resetAll() { erase(PROFILE); erase(AUTO); }
