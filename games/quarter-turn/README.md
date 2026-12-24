# Quarter Turn

A single-player word-guessing game played on a 3D turning cube. It runs in the browser and ships as one HTML file.

**Play it:** open `release/quarter-turn.html`.

## The game

- Each side of the cube can hide a word. Guess it and every letter is marked: right place, wrong place, or not in the word.
- Each layer holds one row from all four sides. Turn it and those rows move to the next side, where they are marked again for that side's word. One guess can teach you about four words.
- Solving a word locks its layer.
- An N×N cube uses N-letter words.

| Mode | What it is |
|---|---|
| Campaign | 54 levels in five chapters. The cube grows once per chapter, 3×3 to 7×7 (5, 7, 14, 14 and 14 levels). Later levels add starter words, pinned layers, a layer that turns by itself, and a last word on the top face. |
| Quick play | Any size, one to four words, three paces, optional top-face word, six materials. |
| Daily cube | Four five-letter words. The same cube for everyone on a given date. |

Progress, settings and the game in play are saved in the browser. Nothing is sent anywhere.

## Develop

```bash
npm install
npm run dev       # local server
npm test          # rules, levels, dictionary
npm run build     # type check, then dist/index.html
```

| Command | Rebuilds |
|---|---|
| `npm run words` | `src/words.data.json`, the dictionary |
| `npm run tune` | `src/limits.ts`, guess limits found by simulated players |
| `npm run balance` | `BALANCE.md`, simulated win rates for every level |

To release: `npm run build && cp dist/index.html release/quarter-turn.html`

## Code map

| File | Job |
|---|---|
| `src/engine.ts` | Rules only, no rendering |
| `src/levels.ts`, `src/story.ts` | Campaign, quick play and daily. `story.ts` contains spoilers. |
| `src/game.ts` | One session: input to moves to animation |
| `src/cube.ts`, `src/atlas.ts` | The cube and its engraved letters |
| `src/stage.ts` | Camera, room, lighting, frame loop |
| `src/app.ts` | Screens and HUD |
| `art/scenes.py`, `art/skins.py` | Blender source for the rooms and cube surfaces |

The rooms are path-traced once in Blender Cycles and shipped as images with a matching light probe. Only the cube is drawn live, so the game can look detailed and still run on phones.

To render a room again (needs the `bpy` Python package): `python art/scenes.py maple <cache-dir> <output-dir>`

## Credits

- Room models, textures and lighting: [Poly Haven](https://polyhaven.com), CC0
- Barlow typeface: SIL Open Font License
- Word lists: SCOWL, through `wordlist-english`
- [three.js](https://threejs.org): MIT
