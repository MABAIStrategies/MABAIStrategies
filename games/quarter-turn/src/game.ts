// One play session: turns input into moves, and moves into animation.
import { BLANK, letterGlyph } from './atlas';
import type { Sound } from './audio';
import type { TileLook } from './cube';
import { FACE } from './cube';
import {
  firstEmpty, GameState, gildedLetters, guess, guessCrown, guessesLeft, hint, isOpen, Mark, newGame, openSides,
  rowMarks, scoreWord, SIDES, SideKnowledge, tideIn, turn, turnBlock,
} from './engine';
import type { LevelSpec } from './levels';
import type { Snapshot } from './save';
import type { Stage } from './stage';
import { HIGH_CONTRAST, PALETTE, Palette, themeById } from './themes';
import { isWord } from './words';

export interface GameEvents {
  /** Anything the HUD shows may have changed. */
  change(): void;
  say(text: string): void;
  solved(word: string): void;
  end(won: boolean): void;
}

const LAYER_FUSED = '#2f9e5b', LAYER_PINNED = '#a5402a', LAYER_TIDE = '#3f8fd6', GILT = '#ffd76a';

export class Game {
  readonly state: GameState;
  side = 0;
  /** Layer the turn buttons act on. */
  selected = 0;
  /** Row the next word goes on, or -1 when the side is full. */
  entry = 0;
  typed = '';
  private busy = false;
  /** Input that arrives during an animation waits here, so nothing is dropped. */
  private queue: (() => void)[] = [];
  private drag: { mode: 'layer' | 'view' | 'idle'; layer: number; face: number; x: number; y: number; startX: number; startT: number; moved: boolean; blocked: boolean } | null = null;
  private ended = false;
  private gilded: [number, number][];

  constructor(readonly spec: LevelSpec, private stage: Stage, private sound: Sound, private events: GameEvents,
    private options: { contrast: boolean; ghosts: boolean }, resume?: Snapshot) {
    this.state = resume?.state ?? newGame(spec.puzzle);
    this.gilded = gildedLetters(spec.puzzle);
    this.side = resume?.side ?? 0;
    if (!isOpen(this.state, this.side)) this.side = openSides(this.state)[0] ?? 0;
  }

  get inCrown() { return this.state.phase === 'crown'; }
  get size() { return this.spec.puzzle.size; }
  get knowledge(): SideKnowledge { return this.state.knowledge[this.inCrown ? SIDES : this.side]; }
  get accepting() { return !this.ended && (this.inCrown || (isOpen(this.state, this.side) && this.entry >= 0)); }
  private get palette(): Palette { return this.options.contrast ? HIGH_CONTRAST : PALETTE; }
  private get cube() { return this.stage.cube!; }
  private get face() { return this.inCrown ? FACE.U : this.side; }

  setOptions(o: { contrast: boolean; ghosts: boolean }) { this.options = o; this.paintAll(); this.events.change(); }

  /** Draws the opening position. Call once the cube is on stage. */
  begin() {
    this.resetEntry();
    this.paintAll();
    if (this.inCrown) this.stage.faceTop(); else this.stage.faceSide(this.side);
    this.events.change();
  }

  snapshot(): Snapshot { return { version: 1, spec: this.spec, state: this.state, side: this.side }; }

  // ---- Looks ----

  private enamel(letter: string, mark: Mark): TileLook {
    const p = this.palette;
    return { glyph: letterGlyph(letter), inkAlpha: 1, ink: p.ink, color: [p.absent, p.present, p.correct][mark], enamel: 1, glow: mark === 2 ? 0.12 : 0, lift: 0 };
  }

  private plain(letter: string | null, alpha = 1): TileLook {
    const t = themeById(this.spec.theme);
    return { glyph: letter ? letterGlyph(letter) : BLANK, inkAlpha: letter ? alpha : 0, ink: t.ink, color: t.tile, enamel: 0, glow: 0, lift: 0 };
  }

  private entryLook(col: number): TileLook {
    const typed = this.typed[col], known = this.options.ghosts ? this.knowledge.known[col] : null;
    const cursor = col === this.typed.length;
    return { ...this.plain(typed ?? known, typed ? 1 : 0.24), glow: cursor ? 0.34 : 0.16, lift: typed ? 0.05 : 0.025 };
  }

  private look(side: number, layer: number, col: number): TileLook {
    const word = this.state.rows[side][layer];
    if (word) {
      const marks = rowMarks(this.state, side, layer);
      if (!marks) return this.plain(word[col]);
      const look = this.enamel(word[col], marks[col]);
      const gilt = this.state.solvedAt[side] === layer && this.gilded.some(([s, i]) => s === side && i === col);
      return gilt ? { ...look, ink: GILT, glow: 0.3 } : look;
    }
    if (!this.inCrown && !this.ended && side === this.side && layer === this.entry && isOpen(this.state, side)) return this.entryLook(col);
    const base = this.plain(null);
    return this.spec.puzzle.words[side] === null ? { ...base, glow: 0, color: themeById(this.spec.theme).body } : base;
  }

  private crownLook(row: number, col: number): TileLook {
    const word = this.state.crownRows[row];
    if (word) return this.enamel(word[col], scoreWord(word, this.spec.puzzle.crown!)[col]);
    if (this.inCrown && row === this.state.crownRows.length) return this.entryLook(col);
    return this.plain(null);
  }

  private paintRow(side: number, layer: number) {
    for (let c = 0; c < this.size; c++) this.cube.paint(side, layer, c, this.look(side, layer, c));
  }

  private paintEntry() {
    if (this.inCrown) {
      const row = this.state.crownRows.length;
      if (row < this.size) for (let c = 0; c < this.size; c++) this.cube.paint(FACE.U, row, c, this.crownLook(row, c));
    } else if (this.entry >= 0) this.paintRow(this.side, this.entry);
  }

  private paintLayers() {
    const s = this.state, t = themeById(this.spec.theme);
    for (let l = 0; l < this.size; l++) {
      if (s.fused[l]) this.cube.paintLayer(l, LAYER_FUSED, 0.6);
      else if (s.pinned.includes(l)) this.cube.paintLayer(l, LAYER_PINNED, 0.5);
      else if (s.puzzle.tide?.layer === l) this.cube.paintLayer(l, LAYER_TIDE, 0.6);
      else this.cube.paintLayer(l, t.body, t.bodyMetal);
    }
  }

  private paintAll() {
    for (let side = 0; side < SIDES; side++) for (let l = 0; l < this.size; l++) this.paintRow(side, l);
    if (this.spec.puzzle.crown) for (let r = 0; r < this.size; r++) for (let c = 0; c < this.size; c++) this.cube.paint(FACE.U, r, c, this.crownLook(r, c));
    this.paintLayers();
  }

  // ---- Choosing where to play ----

  private resetEntry() {
    this.entry = isOpen(this.state, this.side) ? firstEmpty(this.state, this.side) : -1;
    if (this.entry >= 0) this.selected = this.entry;
  }

  goTo(side: number) {
    if (this.ended || this.inCrown || this.later(() => this.goTo(side))) return;
    const old = [this.side, this.entry] as const;
    this.side = side;
    this.typed = '';
    this.resetEntry();
    if (old[1] >= 0) this.paintRow(old[0], old[1]);
    this.paintEntry();
    this.stage.faceSide(side);
    this.events.change();
  }

  /** Selects a layer to turn. An empty row also becomes the row being typed on. */
  select(layer: number) {
    if (this.ended || this.inCrown) return;
    this.selected = layer;
    if (isOpen(this.state, this.side) && this.state.rows[this.side][layer] === null && layer !== this.entry) {
      const old = this.entry;
      this.entry = layer;
      if (old >= 0) this.paintRow(this.side, old);
      this.paintEntry();
    }
    this.sound.tap();
    this.events.change();
  }

  // ---- Typing ----

  key(k: string) {
    if (this.ended) return;
    if (this.later(() => this.key(k))) return;
    if (k === 'enter') { void this.submit(); return; }
    if (!this.accepting) {
      if (k !== 'back') this.events.say(isOpen(this.state, this.side) ? 'No empty rows here. Turn a layer to bring one round.' : 'Nothing to guess on this side.');
      return;
    }
    if (k === 'back') {
      if (!this.typed) return;
      this.typed = this.typed.slice(0, -1);
      this.sound.erase();
    } else {
      if (this.typed.length >= this.size) return;
      this.typed += k;
      this.sound.key();
      void this.cube.bump(this.face, this.inCrown ? this.state.crownRows.length : this.entry, this.typed.length - 1);
    }
    this.paintEntry();
    this.events.change();
  }

  private later(move: () => void): boolean {
    if (this.drag?.mode === 'layer') return true; // a finger is holding a layer: ignore everything else
    if (this.busy && this.queue.length < 12) this.queue.push(move);
    return this.busy;
  }

  private async run(task: () => Promise<void>) {
    this.busy = true;
    try { await task(); } finally { this.busy = false; }
    this.events.change();
    while (this.queue.length && !this.busy && !this.ended) this.queue.shift()!();
  }

  private async submit() {
    const word = this.typed, p = this.spec.puzzle;
    if (!this.accepting) return;
    if (!this.inCrown && guessesLeft(this.state) <= 0) { this.events.say('No guesses left. A twist can still finish it.'); return; }
    if (word.length < this.size) { this.events.say(`${this.size} letters needed`); this.sound.refuse(); return; }
    if (!isWord(word) && !p.words.includes(word) && p.crown !== word) {
      this.events.say('Not in the word list');
      this.sound.refuse();
      if (!this.inCrown) await this.run(() => this.cube.refuse(this.entry, 1));
      return;
    }
    this.typed = '';
    if (this.inCrown) await this.run(() => this.playCrown(word));
    else await this.run(() => this.playGuess(word));
  }

  private async playGuess(word: string) {
    const side = this.side, layer = this.entry;
    const result = guess(this.state, side, layer, word);
    if (!result) return;
    this.entry = -1;
    await this.reveal(result.marks, c => this.cube.flip(side, layer, c, this.enamel(word[c], result.marks[c]), c * 0.11));
    if (result.solved) await this.celebrate([side]);
    if (result.tide) {
      const { layer: l, dir, solved } = result.tide;
      this.events.say('The tide turns');
      this.sound.slide();
      await this.cube.turn('y', l, dir, 0.6);
      this.sound.detent();
      await this.remark(l);
      if (solved.length) await this.celebrate(solved);
    }
    await this.settle();
  }

  private async playCrown(word: string) {
    const row = this.state.crownRows.length, marks = guessCrown(this.state, word);
    if (!marks) return;
    await this.reveal(marks, c => this.cube.flip(FACE.U, row, c, this.enamel(word[c], marks[c]), c * 0.11));
    if (this.state.phase === 'won') { this.sound.solve(); this.events.solved(word); }
    await this.settle();
  }

  private async reveal(marks: Mark[], flip: (c: number) => Promise<void>) {
    this.events.change();
    await Promise.all(marks.map((m, c) => {
      void this.stage.tweens.wait(c * 0.11 + 0.2).then(() => this.sound.mark(m, c));
      return flip(c);
    }));
  }

  // ---- Turning ----

  async turn(quarters: number, layer = this.selected) {
    if (this.ended || this.inCrown || this.later(() => void this.turn(quarters, layer))) return;
    await this.run(() => this.finishTurn(layer, quarters));
  }

  private explainBlock(layer: number): boolean {
    const block = turnBlock(this.state, layer);
    if (!block) return false;
    this.events.say({ fused: 'This layer is locked: it holds a solved word.', pinned: 'This layer is pinned until you solve a word.', 'no-twists': 'No twists left.', phase: '' }[block]);
    this.sound.refuse();
    return true;
  }

  private async finishTurn(layer: number, quarters: number) {
    if (this.explainBlock(layer)) { await this.cube.refuse(layer, Math.sign(quarters) || 1); return; }
    const q = Math.max(-this.state.twistsLeft, Math.min(this.state.twistsLeft, quarters));
    if (this.typed || layer === this.entry) {
      // Lift the unfinished word off before its row leaves.
      this.typed = '';
      const row = this.entry;
      this.entry = -1;
      if (row >= 0) this.paintRow(this.side, row);
    }
    if (!this.cube.heldAngle) { this.sound.slide(); this.cube.hold('y', layer, 0); }
    const result = turn(this.state, layer, q);
    this.events.change();
    await this.cube.release(q);
    this.sound.detent();
    navigator.vibrate?.(12);
    if (!result) return;
    await this.remark(layer);
    if (result.solved.length) await this.celebrate(result.solved);
    await this.settle();
    this.selected = layer;
  }

  /** After a layer moves, every word on it is marked again for its new side. */
  private async remark(layer: number) {
    const flips: Promise<void>[] = [];
    for (let side = 0; side < SIDES; side++) for (let c = 0; c < this.size; c++) {
      const look = this.look(side, layer, c);
      if (this.state.rows[side][layer]) flips.push(this.cube.flip(side, layer, c, look, c * 0.05));
      else this.cube.paint(side, layer, c, look);
    }
    this.events.change();
    await Promise.all(flips);
  }

  // ---- Consequences ----

  private async celebrate(sides: number[]) {
    this.sound.solve();
    navigator.vibrate?.([15, 40, 15]);
    this.paintLayers();
    for (const side of sides) {
      const layer = this.state.solvedAt[side];
      this.paintRow(side, layer);
      this.events.solved(this.spec.puzzle.words[side]!);
      for (let c = 0; c < this.size; c++) void this.cube.bump(side, layer, c, 0.28, c * 0.06);
    }
    await this.stage.tweens.wait(0.5);
  }

  private async settle() {
    const s = this.state;
    if (s.phase === 'won' || s.phase === 'lost') { this.finish(s.phase === 'won'); return; }
    if (s.phase === 'crown') {
      if (!s.crownRows.length) this.events.say('The top face opens');
      this.stage.faceTop();
      this.paintEntry();
    } else if (!isOpen(s, this.side)) {
      const next = [1, 3, 2].map(d => (this.side + d) % SIDES).find(i => isOpen(s, i))!;
      this.side = next;
      this.resetEntry();
      this.paintEntry();
      this.stage.faceSide(next);
    } else {
      this.resetEntry();
      this.paintEntry();
    }
    this.events.change();
  }

  private finish(won: boolean) {
    this.ended = true;
    this.queue = [];
    this.events.change();
    this.events.end(won);
  }

  /** Winning flourish: a real scramble on all three axes, then its exact reverse. */
  async flourish() {
    this.sound.win();
    this.stage.faceSide(this.side);
    const n = this.size, axes = ['x', 'z', 'y'] as const;
    const moves = [0, 1, 2, 3].map(i => [axes[i % 3], (i * 2 + 1) % n, i % 2 ? 1 : -1] as const);
    for (const [axis, layer, q] of moves) { await this.cube.turn(axis, layer, q, 0.17); this.sound.detent(); }
    for (const [axis, layer, q] of [...moves].reverse()) { await this.cube.turn(axis, layer, -q, 0.17); this.sound.detent(); }
  }

  /** Shows the words that were missed, on the first free row of each side. */
  revealAnswers() {
    for (const side of openSides(this.state)) {
      const word = this.spec.puzzle.words[side]!, layer = Math.max(0, firstEmpty(this.state, side));
      for (let c = 0; c < this.size; c++) void this.cube.flip(side, layer, c, { ...this.plain(word[c]), glow: 0.2 }, c * 0.06);
    }
  }

  useHint() {
    if (this.busy || this.ended) return;
    if (this.state.hintsLeft <= 0) { this.events.say('No hints left'); return; }
    const h = hint(this.state, this.inCrown ? SIDES : this.side);
    if (!h) { this.events.say('Only one letter is missing here. You have it.'); return; }
    this.events.say(`Letter ${h.index + 1} is ${h.letter.toUpperCase()}`);
    this.sound.solve();
    this.typed = '';
    this.paintEntry();
    this.events.change();
  }

  get tideIn() { return tideIn(this.state); }

  // ---- Pointer: swipe a row to turn it, swipe anywhere else to look around ----

  pointerDown(x: number, y: number) {
    if (this.busy || this.ended) return;
    const hit = this.stage.pick(x, y);
    const onSide = hit !== null && hit.face < SIDES && !this.inCrown;
    this.drag = { mode: onSide ? 'idle' : 'view', layer: hit?.row ?? 0, face: hit?.face ?? 0, x, y, startX: x, startT: performance.now(), moved: false, blocked: false };
  }

  pointerMove(x: number, y: number) {
    const d = this.drag;
    if (!d || this.busy) return;
    const dx = x - d.startX;
    if (!d.moved && Math.hypot(dx, y - d.y) < 7) return;
    if (!d.moved) {
      d.moved = true;
      if (d.mode === 'idle') {
        if (Math.abs(y - d.y) > Math.abs(dx) * 1.4) { this.drag = null; return; } // vertical swipe: ignore
        d.mode = 'layer';
        d.blocked = turnBlock(this.state, d.layer) !== null;
        this.selected = d.layer;
        if (!d.blocked) this.sound.slide();
        this.events.change();
      }
    }
    if (d.mode === 'layer') {
      const angle = dx / this.stage.edgePx * (Math.PI / 2), limit = Math.min(2, this.state.twistsLeft) * Math.PI / 2 + 0.15;
      this.cube.hold('y', d.layer, d.blocked ? Math.atan(angle * 2) * 0.05 : Math.max(-limit, Math.min(limit, angle)));
    } else if (!this.inCrown) {
      this.stage.nudge((x - d.x) * 0.008);
    }
    d.x = x;
  }

  pointerUp(x: number) {
    const d = this.drag;
    this.drag = null;
    if (!d || this.busy) return;
    if (!d.moved) { if (d.mode === 'idle') { if (d.face === this.side) this.select(d.layer); else this.goTo(d.face); } return; }
    if (d.mode === 'layer') {
      const angle = this.cube.heldAngle, speed = (x - d.startX) / Math.max(40, performance.now() - d.startT);
      let quarters = Math.round(angle / (Math.PI / 2));
      if (quarters === 0 && (Math.abs(angle) > 0.5 || (Math.abs(speed) > 0.35 && Math.abs(angle) > 0.12))) quarters = Math.sign(angle);
      if (d.blocked) void this.run(() => this.finishTurn(d.layer, Math.sign(angle) || 1));
      else if (quarters === 0) void this.run(() => this.cube.release(0, 0.18));
      else void this.run(() => this.finishTurn(d.layer, quarters));
    } else if (!this.inCrown) {
      const nearest = this.stage.nearestSide();
      if (nearest === this.side) this.stage.faceSide(this.side); else this.goTo(nearest);
    }
  }
}
