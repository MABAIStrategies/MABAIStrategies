// The six cubes: surface, colours and the room each one sits in.
export interface Theme {
  id: string;
  name: string;
  room: string;
  tile: string;        // tile surface colour
  ink: string;         // letters on an unmarked tile
  body: string;        // the frame between tiles
  bodyMetal: number;
  metal: number;
  rough: number;
  coat: number;        // clear coat strength
  skin: number;        // surface detail strength
  relief: number;      // engraving depth
  light: number;       // environment intensity
  accent: string;      // UI accent
}

export const THEMES: Theme[] = [
  { id: 'maple', name: 'Maple', room: 'The workbench', tile: '#dcb57e', ink: '#2b1507', body: '#2f1b10', bodyMetal: 0, metal: 0, rough: 0.5, coat: 0.35, skin: 0.9, relief: 1, light: 0.8, accent: '#f0b765' },
  { id: 'porcelain', name: 'Porcelain', room: 'The kiln room', tile: '#eceeec', ink: '#173a86', body: '#1b3f8b', bodyMetal: 0, metal: 0, rough: 0.2, coat: 1, skin: 0.8, relief: 0.7, light: 0.95, accent: '#9cbcf5' },
  { id: 'seaglass', name: 'Sea glass', room: 'The shoreline', tile: '#8ecbbd', ink: '#083a3b', body: '#1d5552', bodyMetal: 0, metal: 0, rough: 0.55, coat: 0.25, skin: 0.9, relief: 0.8, light: 0.85, accent: '#8fe0cd' },
  { id: 'steel', name: 'Steel', room: 'The machine shop', tile: '#c3c8ce', ink: '#101317', body: '#1b1d21', bodyMetal: 0.5, metal: 0.75, rough: 0.42, coat: 0, skin: 1, relief: 1.1, light: 1.25, accent: '#ffb14a' },
  { id: 'marble', name: 'Marble', room: 'The ballroom', tile: '#efe9df', ink: '#2a1d10', body: '#b98a3e', bodyMetal: 1, metal: 0, rough: 0.22, coat: 0.7, skin: 1, relief: 0.9, light: 0.85, accent: '#eccb87' },
  { id: 'meteorite', name: 'Meteorite', room: 'The night field', tile: '#d3d8e2', ink: '#0d1018', body: '#0c0e14', bodyMetal: 0.4, metal: 0.8, rough: 0.36, coat: 0.2, skin: 1, relief: 1.1, light: 2.6, accent: '#a9c4ff' },
];

export const themeById = (id: string): Theme => THEMES.find(t => t.id === id) ?? THEMES[0];

const plates = import.meta.glob<string>('./assets/*-plate.webp', { eager: true, query: '?inline', import: 'default' });
const envs = import.meta.glob<string>('./assets/*-env.webp', { eager: true, query: '?inline', import: 'default' });
const skins = import.meta.glob<string>('./assets/*-skin.webp', { eager: true, query: '?inline', import: 'default' });

export const themeAssets = (id: string) => ({
  plate: plates[`./assets/${id}-plate.webp`],
  env: envs[`./assets/${id}-env.webp`],
  skin: skins[`./assets/${id}-skin.webp`],
});

export interface Palette { correct: string; present: string; absent: string; ink: string }
export const PALETTE: Palette = { correct: '#1f8a4a', present: '#d59a10', absent: '#3b3e44', ink: '#ffffff' };
export const HIGH_CONTRAST: Palette = { correct: '#e8590c', present: '#2b8fe0', absent: '#33363b', ink: '#ffffff' };
