// Screens, HUD and progress.
import { Sound } from './audio';
import { BLANK, letterGlyph, numberGlyph } from './atlas';
import { FACE } from './cube';
import type { Quality } from './device';
import { guessesLeft, isOpen, openSides, rowMarks, SIDES } from './engine';
import { Game } from './game';
import { icon } from './icons';
import {
  campaignLevel, dailyLevel, dayKey, firstLevel, LEVEL_COUNT, LevelSpec, locate, Pace, PACES, quickLevel, QuickOptions, SHAPES,
} from './levels';
import { clearGame, loadGame, loadProfile, Profile, resetAll, saveGame, saveProfile, Snapshot } from './save';
import { Stage } from './stage';
import { CHAPTERS, sentenceEnds, storyWords } from './story';
import { HIGH_CONTRAST, PALETTE, themeById, THEMES } from './themes';
import { SIZES } from './words';

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!;
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const FACE_ORDER = [FACE.F, FACE.R, FACE.U, FACE.B, FACE.L, FACE.D];
const TITLE_WORDS = ['twist', 'guess', 'solve', 'layer', 'words'];

type Actions = Record<string, (el: HTMLElement) => void>;

export class App {
  private stage: Stage;
  private sound = new Sound();
  private profile: Profile = loadProfile();
  private game: Game | null = null;
  private ui = $('#ui');
  private tools = $('#tools');
  private toastEl = $('#toast');
  private modalEl = $('#modal');
  private toastTimer = 0;
  private screenId = 0;
  private chapter = 0;
  private actions: Actions = {};
  private modalActions: Actions = {};
  private lastFocus: HTMLElement | null = null;
  private mapDrag: { x: number; y: number; moved: boolean } | null = null;

  constructor(private canvas: HTMLCanvasElement, private source: string) {
    this.stage = new Stage(canvas, this.profile.settings.quality);
    this.stage.onFrame = () => this.placeTools();
    this.applySettings();
    this.bind();
  }

  async start() {
    this.chapter = locate(this.nextLevel()).chapter;
    await this.title();
  }

  // ---- Input ----

  private bind() {
    const click = (map: () => Actions) => (e: Event) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (!el || el.hasAttribute('disabled')) return;
      this.sound.unlock();
      map()[el.dataset.a!]?.(el);
    };
    this.ui.addEventListener('click', click(() => this.actions));
    this.tools.addEventListener('click', click(() => this.actions));
    this.modalEl.addEventListener('click', click(() => this.modalActions));

    // Letters respond on press, not release, so fast typing never drops one.
    this.ui.addEventListener('pointerdown', e => {
      const key = (e.target as HTMLElement).closest<HTMLElement>('[data-key]');
      if (!key) return;
      e.preventDefault();
      this.sound.unlock();
      this.game?.key(key.dataset.key!);
    });
    // Assistive tech activates buttons with a click that has no pointer behind it.
    this.ui.addEventListener('click', e => {
      const key = (e.target as HTMLElement).closest<HTMLElement>('[data-key]');
      if (key && e.detail === 0) this.game?.key(key.dataset.key!);
    });
    window.addEventListener('keydown', e => this.onKey(e));

    const c = this.canvas;
    c.addEventListener('pointerdown', e => {
      this.sound.unlock();
      try { c.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      if (this.game) this.game.pointerDown(e.clientX, e.clientY);
      else this.mapDrag = { x: e.clientX, y: e.clientY, moved: false };
    });
    c.addEventListener('pointermove', e => {
      if (this.game) { this.game.pointerMove(e.clientX, e.clientY); return; }
      const d = this.mapDrag;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      d.moved = true; d.x = e.clientX; d.y = e.clientY;
      this.stage.nudge(dx * 0.009, dy * 0.007);
    });
    const up = (e: PointerEvent) => {
      if (this.game) { this.game.pointerUp(e.clientX); return; }
      const d = this.mapDrag;
      this.mapDrag = null;
      if (d && !d.moved && this.actions.level) this.tapMap(e.clientX, e.clientY);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
  }

  private onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!this.modalEl.hidden) { if (e.key === 'Escape' && this.modalActions.close) this.modalActions.close(this.modalEl); return; }
    const g = this.game;
    if (!g) { if (e.key === 'Escape') this.actions.home?.(this.ui); return; }
    this.sound.unlock();
    const k = e.key;
    const focused = document.activeElement as HTMLElement | null;
    if (k === 'Enter' && focused?.matches('button') && focused.matches(':focus-visible')) return;
    if (/^[a-z]$/i.test(k)) g.key(k.toLowerCase());
    else if (k === 'Enter') g.key('enter');
    else if (k === 'Backspace') g.key('back');
    else if (k === 'ArrowUp') g.select(Math.max(0, g.selected - 1));
    else if (k === 'ArrowDown') g.select(Math.min(g.size - 1, g.selected + 1));
    else if (k === 'ArrowRight') { if (e.shiftKey) g.goTo((g.side + 1) % SIDES); else void g.turn(1); }
    else if (k === 'ArrowLeft') { if (e.shiftKey) g.goTo((g.side + 3) % SIDES); else void g.turn(-1); }
    else if (k === '?') g.useHint();
    else if (k === 'Escape') this.pause();
    else return;
    e.preventDefault();
  }

  // ---- Helpers ----

  private applySettings() {
    const s = this.profile.settings;
    this.sound.effects = s.sound;
    this.sound.setMusic(s.music);
    this.stage.reducedMotion = !s.motion || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const p = s.contrast ? HIGH_CONTRAST : PALETTE, root = document.documentElement.style;
    root.setProperty('--correct', p.correct);
    root.setProperty('--present', p.present);
    root.setProperty('--absent', p.absent);
    this.game?.setOptions(s);
  }

  private save() { saveProfile(this.profile); }

  private say(text: string) {
    if (!text) return;
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), 1500 + text.length * 45);
  }

  /** Swaps the screen and tells the stage which part of it the cube may use. */
  private screen(name: string, html: string, actions: Actions): number {
    this.ui.className = name;
    this.ui.innerHTML = html;
    this.actions = actions;
    this.tools.hidden = true;
    this.stage.idleSpin = 0;
    this.fitHole();
    return ++this.screenId;
  }

  private fitHole() {
    const hole = this.ui.querySelector('.hole');
    if (hole) this.stage.setHole(hole.getBoundingClientRect());
  }

  private modal(html: string, actions: Actions, label: string) {
    this.lastFocus ??= document.activeElement as HTMLElement | null;
    this.modalEl.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${label}" tabindex="-1">${html}</div>`;
    this.modalActions = actions;
    this.modalEl.hidden = false;
    this.ui.inert = this.tools.inert = true;
    $('.sheet', this.modalEl).focus({ preventScroll: true });
  }

  private closeModal() {
    this.modalEl.hidden = true;
    this.modalEl.innerHTML = '';
    this.ui.inert = this.tools.inert = false;
    if (this.lastFocus?.isConnected) this.lastFocus.focus({ preventScroll: true });
    this.lastFocus = null;
  }

  private ask(question: string, detail: string, yes: string, then: () => void) {
    this.modal(`<h2>${question}</h2><p>${detail}</p><div class="row"><button data-a="close">Cancel</button><button class="main" data-a="yes">${yes}</button></div>`, {
      close: () => this.closeModal(),
      yes: () => { this.closeModal(); then(); },
    }, question);
  }

  private accent(themeId: string) { document.documentElement.style.setProperty('--accent', themeById(themeId).accent); }
  private stars(n: number, of = 3) { return `<span class="stars" aria-label="${n} of ${of} stars">${Array.from({ length: of }, (_, i) => icon(i < n ? 'star' : 'starOff')).join('')}</span>`; }
  private nextLevel() { for (let l = 1; l <= LEVEL_COUNT; l++) if (!this.profile.stars[l]) return l; return LEVEL_COUNT; }
  private unlocked(level: number) { return level === 1 || !!this.profile.stars[level - 1] || !!this.profile.stars[level]; }

  // ---- Title ----

  private async title() {
    this.game = null;
    const p = this.profile, saved = loadGame(), next = this.nextLevel(), cleared = Object.keys(p.stars).length;
    const today = p.days[dayKey()];
    const id = this.screen('title', `
      <header><h1>Quarter Turn</h1><p>Guess the words. Turn the cube.</p></header>
      <div class="hole"></div>
      <nav>
        ${saved ? `<button class="main" data-a="resume"><b>Continue</b><small>${saved.spec.title}</small></button>` : ''}
        <button class="${saved ? '' : 'main'}" data-a="campaign"><b>Campaign</b><small>${cleared === LEVEL_COUNT ? 'Every level cleared' : `Level ${next} of ${LEVEL_COUNT}`}</small></button>
        <button data-a="quick"><b>Quick play</b><small>Any size, any pace</small></button>
        <button data-a="daily"><b>Daily cube</b><small>${today ? (today.won ? `Solved in ${today.guesses}` : 'Played today') : 'Four words a day'}</small></button>
        <div class="row">
          <button class="quiet" data-a="help">${icon('help')}How to play</button>
          <button class="quiet" data-a="stats">${icon('chart')}Stats</button>
          <button class="quiet" data-a="settings">${icon('gear')}Settings</button>
        </div>
      </nav>
      <button class="export quiet" data-a="export">Export code</button>`, {
      resume: () => saved && void this.play(saved.spec, saved),
      campaign: () => void this.campaign(),
      quick: () => this.quickSetup(),
      daily: () => this.daily(),
      help: () => this.help(),
      stats: () => this.statsSheet(),
      settings: () => this.settings(),
      export: () => void this.exportCode(),
    });
    const theme = themeById(p.theme);
    this.accent(theme.id);
    if (!await this.stage.show(theme, 5) || id !== this.screenId) return;
    const cube = this.stage.cube!, colors = [PALETTE.absent, PALETTE.present, PALETTE.correct];
    for (let f = 0; f < 6; f++) for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
      const mark = (r * 7 + c * 3 + f * 5) % 6, word = TITLE_WORDS[(r + f) % 5];
      cube.paint(f, r, c, { glyph: letterGlyph(word[c]), inkAlpha: 1, ...(mark < 3 ? { color: colors[mark], ink: '#ffffff', enamel: 1 } : {}) });
    }
    this.stage.faceSide(0, true);
    this.stage.idleSpin = 0.16;
    void this.titleTurns(id);
  }

  /** The title cube turns on all three axes, then retraces its steps. */
  private async titleTurns(id: number) {
    const { stage } = this, cube = stage.cube!;
    const live = () => id === this.screenId && stage.cube === cube && !stage.reducedMotion;
    const axes = ['x', 'y', 'z'] as const;
    while (live()) {
      const moves = Array.from({ length: 4 }, () => [axes[Math.floor(Math.random() * 3)], 1 + Math.floor(Math.random() * 3), Math.random() < 0.5 ? 1 : -1] as const); // inner layers keep the words upright
      for (const [a, l, q] of [...moves, ...moves.map(([a, l, q]) => [a, l, -q] as const).reverse()]) {
        await stage.tweens.wait(0.7);
        if (!live()) return;
        await cube.turn(a, l, q, 0.55);
      }
    }
  }

  // ---- Campaign ----

  private async campaign(chapter = this.chapter) {
    this.game = null;
    this.chapter = chapter;
    const p = this.profile, c = CHAPTERS[chapter], first = firstLevel(chapter), levels = SHAPES[chapter].map((_, i) => first + i);
    const reached = locate(this.nextLevel()).chapter;
    const total = Object.values(p.stars).reduce((a, b) => a + b, 0);
    const id = this.screen('campaign', `
      <header class="bar"><button class="icon" data-a="home" aria-label="Back to title">${icon('back')}</button><h2>Campaign</h2><span class="tally">${icon('star')}${total} / ${LEVEL_COUNT * 3}</span></header>
      <div class="hole"></div>
      <section class="panel">
        <div class="tabs" role="tablist">${CHAPTERS.map((x, i) => `<button role="tab" aria-selected="${i === chapter}" data-a="chapter" data-n="${i}" ${i > reached ? 'disabled' : ''} aria-label="Chapter ${i + 1}, ${x.size} by ${x.size}">${i > reached ? icon('lock') : `${x.size}×${x.size}`}</button>`).join('')}</div>
        <h3>${c.name}</h3><p>${c.intro}</p>
        <div class="levels">${levels.map(l => {
          const s = p.stars[l] ?? 0, open = this.unlocked(l);
          return `<button data-a="level" data-n="${l}" class="${s ? 'done' : open ? 'next' : ''}" ${open ? '' : 'disabled'} aria-label="Level ${l}${s ? `, ${s} stars` : open ? '' : ', locked'}"><b>${l}</b>${s ? this.stars(s) : ''}</button>`;
        }).join('')}</div>
        <div class="tray"></div>
      </section>`, {
      home: () => void this.title(),
      chapter: el => void this.campaign(Number(el.dataset.n)),
      level: el => this.openLevel(Number(el.dataset.n)),
      word: el => this.moveWord(Number(el.dataset.n)),
      story: () => this.story(),
    });
    this.drawTray();
    this.accent(c.theme);
    if (!await this.stage.show(themeById(c.theme), 3) || id !== this.screenId) return;
    this.paintMap();
    const at = FACE_ORDER[Math.floor((first - 1) / 9)];
    this.stage.faceSide(at < SIDES ? at : 0, true);
  }

  /** The level cube is a real 3x3x3: one sticker for each of the 54 levels. */
  private paintMap() {
    const cube = this.stage.cube!, next = this.nextLevel();
    for (let l = 1; l <= LEVEL_COUNT; l++) {
      const i = (l - 1) % 9, face = FACE_ORDER[Math.floor((l - 1) / 9)];
      const done = !!this.profile.stars[l];
      cube.paint(face, Math.floor(i / 3), i % 3, {
        glyph: numberGlyph(l), inkAlpha: done || l === next ? 1 : 0.35,
        ...(done ? { color: themeById(CHAPTERS[locate(l).chapter].theme).accent, ink: '#17130d', enamel: 1, glow: this.profile.stars[l] === 3 ? 0.35 : 0 } : { glow: l === next ? 0.4 : 0 }),
      });
    }
  }

  private tapMap(x: number, y: number) {
    const hit = this.stage.pick(x, y);
    if (!hit) return;
    const level = FACE_ORDER.indexOf(hit.face as typeof FACE_ORDER[number]) * 9 + hit.row * 3 + hit.col + 1;
    if (this.unlocked(level)) this.openLevel(level); else this.say(`Level ${level} is locked`);
  }

  private openLevel(level: number) {
    const replay = !!this.profile.stars[level];
    void this.play(campaignLevel(level, !replay, Date.now()));
  }

  // Found words sit in a tray, out of order. Nothing explains why.
  private trayFor(chapter: number): (string | null)[] {
    return this.profile.trays[chapter] ??= storyWords(CHAPTERS[chapter]).map(() => null);
  }

  private drawTray(picked = -1) {
    const el = this.ui.querySelector<HTMLElement>('.tray');
    if (!el) return;
    const c = CHAPTERS[this.chapter], order = storyWords(c), tray = this.trayFor(this.chapter), found = this.profile.found[this.chapter]?.length ?? 0;
    if (this.profile.read[this.chapter]) {
      const all = CHAPTERS.every((_, i) => this.profile.read[i]);
      el.innerHTML = `<blockquote>${c.text}</blockquote>${all ? `<button data-a="story">${icon('book')}Read it all</button>` : ''}`;
      return;
    }
    const ends = new Set(sentenceEnds(c));
    el.innerHTML = `<h4>Words found <span>${found} of ${order.length}</span></h4><div class="words">${tray.map((w, i) => {
      const set = w !== null && w === order[i];
      return `<button data-a="word" data-n="${i}" class="${w ? 'has' : ''}${set ? ' set' : ''}${i === picked ? ' picked' : ''}" ${found ? '' : 'disabled'} aria-pressed="${i === picked}">${w ?? '&nbsp;'}</button>${ends.has(i + 1) ? '<i></i>' : ''}`;
    }).join('')}</div>`;
  }

  private pickedWord = -1;
  private moveWord(i: number) {
    const tray = this.trayFor(this.chapter), from = this.pickedWord;
    this.sound.tap();
    if (from < 0 || from === i) {
      this.pickedWord = from === i || !tray[i] ? -1 : i;
      this.drawTray(this.pickedWord);
      return;
    }
    [tray[from], tray[i]] = [tray[i], tray[from]];
    this.pickedWord = -1;
    const order = storyWords(CHAPTERS[this.chapter]);
    if ((tray[i] && tray[i] === order[i]) || (tray[from] && tray[from] === order[from])) this.sound.detent();
    if (order.every((w, k) => tray[k] === w)) {
      this.profile.read[this.chapter] = true;
      this.sound.win();
    }
    this.save();
    this.drawTray();
  }

  private story() {
    this.modal(`<h2>One quarter turn at a time</h2><div class="story">${CHAPTERS.map(c => `<p>${c.text}</p>`).join('')}</div><div class="row"><button class="main" data-a="close">Close</button></div>`, { close: () => this.closeModal() }, 'The story');
  }

  /** Files a newly found story word, in a slot that is not its own if any other is free. */
  private keepWord(chapter: number, word: string) {
    const found = this.profile.found[chapter] ??= [];
    if (found.includes(word)) return;
    found.push(word);
    const tray = this.trayFor(chapter), order = storyWords(CHAPTERS[chapter]);
    const free = tray.flatMap((w, i) => (w === null ? [i] : []));
    tray[free.find(i => order[i] !== word) ?? free[0]] = word;
  }

  // ---- Quick play and daily ----

  private quickSetup() {
    const q: QuickOptions = { ...this.profile.quick };
    const choice = <T extends string | number>(name: keyof QuickOptions, label: string, items: [T, string][]) =>
      `<fieldset><legend>${label}</legend><div class="choices">${items.map(([v, t]) => `<button data-a="set" data-k="${name}" data-v="${v}" aria-pressed="${String(q[name]) === String(v)}">${t}</button>`).join('')}</div></fieldset>`;
    const draw = () => {
      const { puzzle } = quickLevel(q, 1);
      return `
        <h2>Quick play</h2>
        ${choice('size', 'Cube', SIZES.map(s => [s, `${s}×${s}`]))}
        ${choice('sides', 'Sides with a word', [[1, '1'], [2, '2'], [3, '3'], [4, '4']])}
        ${choice('pace', 'Pace', (Object.keys(PACES) as Pace[]).map(k => [k, PACES[k].label]))}
        <p class="note">${PACES[q.pace].about}</p>
        ${choice('crown', 'Crown word on top', [['false', 'Off'], ['true', 'On']])}
        ${choice('theme', 'Material', THEMES.map(t => [t.id, t.name]))}
        <p class="sum"><b>${puzzle.guesses}</b> guesses <b>${puzzle.twists}</b> twists <b>${puzzle.hints}</b> hint${puzzle.hints === 1 ? '' : 's'}</p>
        <div class="row"><button data-a="close">Back</button><button class="main" data-a="go">Play</button></div>`;
    };
    const actions: Actions = {
      close: () => this.closeModal(),
      set: el => {
        const k = el.dataset.k as keyof QuickOptions, v = el.dataset.v!;
        Object.assign(q, { [k]: k === 'size' || k === 'sides' ? Number(v) : k === 'crown' ? v === 'true' : v });
        this.sound.tap();
        const sheet = $('.sheet', this.modalEl), top = sheet.scrollTop;
        sheet.innerHTML = draw();
        sheet.scrollTop = top;
        sheet.querySelector<HTMLElement>(`[data-k="${k}"][data-v="${v}"]`)?.focus({ preventScroll: true });
      },
      go: () => {
        this.profile.quick = q; this.save(); this.closeModal();
        void this.play(quickLevel(q, Math.floor(Math.random() * 2 ** 31)));
      },
    };
    this.modal(draw(), actions, 'Quick play');
  }

  private daily() {
    const day = dayKey(), done = this.profile.days[day];
    if (done) { this.dailyDone(day); return; }
    const saved = loadGame();
    if (saved?.spec.id === `d${day}`) void this.play(saved.spec, saved);
    else void this.play(dailyLevel(day));
  }

  private dayStreak(): number {
    let n = 0;
    const d = new Date();
    if (!this.profile.days[dayKey(d)]) d.setDate(d.getDate() - 1);
    while (this.profile.days[dayKey(d)]?.won) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  private shareText(day: string): string {
    const r = this.profile.days[day], max = dailyLevel(day).puzzle.guesses;
    return `Quarter Turn ${day}\n${r.won ? `Solved in ${r.guesses}/${max} guesses, ${r.twists} twists` : `Not today (${max} guesses)`}\nDaily streak: ${this.dayStreak()}`;
  }

  private dailyDone(day: string) {
    const r = this.profile.days[day], words = dailyLevel(day).puzzle.words.map(w => `<b class="up">${w}</b>`).join(' ');
    this.modal(`<h2>${r.won ? 'Daily cube solved' : 'Daily cube played'}</h2>
      <p class="sum"><b>${r.guesses}</b> guesses <b>${r.twists}</b> twists <b>${this.dayStreak()}</b> day streak</p><p class="found">${words}</p><p>A new cube arrives at midnight.</p>
      <div class="row"><button data-a="copy">${icon('copy')}Copy result</button><button class="main" data-a="close">Done</button></div>`, {
      close: () => { this.closeModal(); if (this.game) void this.title(); },
      copy: () => void this.copy(this.shareText(day)),
    }, 'Daily result');
  }

  private async copy(text: string) {
    try { await navigator.clipboard.writeText(text); this.say('Copied'); }
    catch { this.say('Copying is blocked here'); }
  }

  // ---- Playing ----

  private async play(spec: LevelSpec, resume?: Snapshot) {
    this.game = null;
    const id = this.screen('play', `
      <header class="bar">
        <button class="icon" data-a="pause" aria-label="Menu">${icon('menu')}</button>
        <div class="count" id="guesses"><b></b><small>guesses</small></div>
        <div class="count" id="twists"><b></b><small>twists</small></div>
        <button class="icon hint" data-a="hint" aria-label="Hint">${icon('bulb')}<i></i></button>
      </header>
      <div class="chips"></div>
      <div class="hole"></div>
      <p class="coach" hidden></p>
      <div class="keys" aria-label="Keyboard">${ROWS.map((r, i) => `<div>${i === 2 ? '<button class="wide" data-key="enter">Enter</button>' : ''}${[...r].map(k => `<button data-key="${k}">${k}</button>`).join('')}${i === 2 ? `<button class="wide" data-key="back" aria-label="Delete">${icon('erase')}</button>` : ''}</div>`).join('')}</div>`, {
      pause: () => this.pause(),
      hint: () => this.game?.useHint(),
      side: el => this.game?.goTo(Number(el.dataset.n)),
      left: () => void this.game?.turn(-1),
      right: () => void this.game?.turn(1),
    });
    this.accent(spec.theme);
    this.profile.theme = spec.theme;
    if (!await this.stage.show(themeById(spec.theme), spec.puzzle.size) || id !== this.screenId) return;
    const game = new Game(spec, this.stage, this.sound, {
      change: () => { if (this.game === game) this.hud(); },
      say: t => this.say(t),
      solved: word => { if (spec.story) { this.keepWord(locate(spec.level!).chapter, word); this.save(); } },
      end: won => void this.finish(game, won),
    }, this.profile.settings, resume);
    this.game = game;
    this.buildTools();
    this.stage.faceSide(game.side, true);
    game.begin();
  }

  private buildTools() {
    const g = this.game!, p = g.spec.puzzle;
    this.tools.innerHTML = `<button class="turn" data-a="left" aria-label="Turn this layer left">${icon('left')}</button><button class="turn" data-a="right" aria-label="Turn this layer right">${icon('right')}</button>`
      + Array.from({ length: p.size }, () => '<span class="tag"></span>').join('');
    this.tools.hidden = false;
  }

  private hud() {
    const g = this.game!, s = g.state, p = g.spec.puzzle;
    const set = (sel: string, n: number) => {
      const el = $(sel, this.ui), b = $('b', el);
      b.textContent = String(n);
      el.classList.toggle('low', n <= 1);
    };
    set('#guesses', guessesLeft(s));
    set('#twists', s.twistsLeft);
    const hintButton = $('.hint', this.ui);
    $('i', hintButton).textContent = String(s.hintsLeft);
    hintButton.toggleAttribute('disabled', s.hintsLeft === 0);
    hintButton.setAttribute('aria-label', `Hint, ${s.hintsLeft} left`);

    const label = (i: number) => {
      const k = s.knowledge[i], answer = i === SIDES ? p.crown : p.words[i];
      if (!answer) return '<em>blank</em>';
      const solved = i === SIDES ? s.phase === 'won' : s.solvedAt[i] >= 0;
      const loose = Object.entries(k.keys).filter(([c, m]) => m === 1 && !k.known.includes(c)).map(([c]) => c).join('');
      return `<span class="slots">${[...answer].map((c, n) => `<u class="${solved || k.known[n] ? 'on' : ''}">${solved ? c : k.known[n] ?? ''}</u>`).join('')}</span><span class="loose">${solved ? '' : loose}</span>`;
    };
    const chips = $('.chips', this.ui);
    chips.innerHTML = g.inCrown || s.phase === 'won' && p.crown
      ? `<div class="chip here crown">${label(SIDES)}</div>`
      : p.words.map((w, i) => `<button class="chip${i === g.side ? ' here' : ''}${w && !isOpen(s, i) ? ' solved' : ''}" data-a="side" data-n="${i}" aria-label="Side ${i + 1}${w ? isOpen(s, i) ? '' : ', solved' : ', blank'}" aria-current="${i === g.side}">${label(i)}</button>`).join('');

    this.ui.querySelectorAll<HTMLElement>('.keys [data-key]').forEach(b => {
      const m = g.knowledge.keys[b.dataset.key!];
      if (b.dataset.key!.length === 1) b.dataset.mark = m === undefined ? '' : String(m);
    });

    this.tools.querySelectorAll<HTMLElement>('.tag').forEach((tag, l) => {
      const tide = p.tide?.layer === l ? g.tideIn : null;
      const html = s.fused[l] ? icon('lock') : s.pinned.includes(l) ? icon('pin') : tide !== null ? `${icon(p.tide!.dir > 0 ? 'right' : 'left')}${tide}` : '';
      if (tag.innerHTML !== html) tag.innerHTML = html;
      tag.className = `tag ${s.fused[l] ? 'fused' : s.pinned.includes(l) ? 'pinned' : tide !== null ? 'tide' : 'none'}`;
    });
    this.tools.hidden = g.inCrown || s.phase === 'won' || s.phase === 'lost';
    this.coach();
    if (s.phase === 'sides' || s.phase === 'crown') saveGame(g.snapshot());
  }

  /** Keeps the turn buttons and layer tags beside the cube. */
  private placeTools() {
    this.fitHole();
    const g = this.game, cube = this.stage.cube;
    if (!g || !cube || this.tools.hidden) return;
    const settled = this.stage.nearestSide() === g.side;
    this.tools.classList.toggle('away', !settled);
    const [left, right, ...tags] = [...this.tools.children] as HTMLElement[];
    const w = this.canvas.clientWidth, next = (g.side + 1) % SIDES;
    const move = (el: HTMLElement, x: number, y: number) => { el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`; };
    const a = this.stage.project(cube.rowEnd(g.side, g.selected, -1)), b = this.stage.project(cube.rowEnd(next, g.selected, 1));
    move(left, Math.max(24, a.x - 32), a.y);
    move(right, Math.min(w - 24, b.x + 32), b.y);
    tags.forEach((tag, l) => {
      const p = this.stage.project(cube.rowEnd(next, l, 1));
      move(tag, Math.min(w - (l === g.selected ? 62 : 20), p.x + (l === g.selected ? 74 : 26)), p.y);
    });
  }

  /** One line of help the first time something new appears. */
  private coach() {
    const g = this.game!, s = g.state, p = g.spec.puzzle, el = $('.coach', this.ui);
    const seen = this.profile.tips, sides = p.words.filter(Boolean).length;
    const tips: [string, boolean, string][] = [
      ['type', s.guesses === 0 && g.spec.level === 1, `Type a ${['', '', '', 'three', 'four', 'five', 'six', 'seven'][p.size]}-letter word and press Enter.`],
      ['room', g.entry < 0 && !g.inCrown && isOpen(s, g.side) && !s.twistsUsed, 'This side is full. Swipe a layer sideways, or use the arrows beside it, to bring round an empty row.'],
      ['marks', s.guesses === 1 && !s.twistsUsed, 'Green: right letter, right place. Gold: in the word, wrong place. Grey: not in the word.'],
      ['sides', sides > 1 && s.guesses === 0, 'Two sides hide a word now. Swipe below the cube, or tap the chips above it, to walk round.'],
      ['share', sides > 1 && s.guesses >= 1 && !s.twistsUsed && !g.inCrown, 'Twist a guessed row onto the next side and it is marked again for that word, without using a guess.'],
      ['fuse', s.fused.some(Boolean) && openSides(s).length > 0, 'A solved word locks its layer. Tap an empty row to choose where your next word goes.'],
      ['seeds', p.seeds.length > 0 && s.twistsUsed === 0, 'There is already a word on this cube. Find it and turn it onto a side that needs clues.'],
      ['pinned', s.pinned.length > 0, 'Pinned layers cannot turn until you solve a word.'],
      ['tide', p.tide !== null, 'The blue layer turns by itself. The number beside it counts the guesses left until it does.'],
      ['crown', g.inCrown, 'One last word, on the top face. The gilded letters on the solved sides are in it.'],
    ];
    const tip = tips.find(([k, when]) => when && !seen[k]);
    // A tip stays until the situation it describes has passed.
    for (const [k, when] of tips) if (el.dataset.tip === k && !when) { seen[k] = true; this.save(); }
    const text = tip?.[2] ?? '';
    el.dataset.tip = tip?.[0] ?? '';
    if (el.textContent !== text) el.textContent = text;
    el.hidden = !text;
  }

  private pause() {
    const g = this.game;
    if (!g || g.state.phase === 'won' || g.state.phase === 'lost') return;
    this.modal(`<h2>${g.spec.title}</h2><p>Your game is saved after every move.</p>
      <div class="stack"><button class="main" data-a="close">Keep playing</button><button data-a="help">How to play</button><button data-a="settings">Settings</button>
      ${g.spec.mode === 'daily' ? '' : '<button data-a="restart">Start this cube again</button>'}<button data-a="leave">Leave to title</button></div>`, {
      close: () => this.closeModal(),
      help: () => this.help(() => this.pause()),
      settings: () => this.settings(() => this.pause()),
      restart: () => { this.closeModal(); clearGame(); void this.play(g.spec); },
      leave: () => { this.closeModal(); void this.title(); },
    }, 'Paused');
  }

  private async finish(game: Game, won: boolean) {
    const { spec, state } = game, p = this.profile, id = this.screenId;
    clearGame();
    const underPar = state.guesses <= spec.par, noHints = state.hintsUsed === 0;
    const stars = won ? 1 + Number(underPar) + Number(noHints) : 0;
    p.stats.played++;
    p.stats.guesses += state.guesses;
    p.stats.twists += state.twistsUsed;
    if (won) { p.stats.won++; p.stats.streak++; p.stats.best = Math.max(p.stats.best, p.stats.streak); } else p.stats.streak = 0;
    const firstClear = won && spec.mode === 'campaign' && !p.stars[spec.level!];
    if (won && spec.mode === 'campaign') p.stars[spec.level!] = Math.max(p.stars[spec.level!] ?? 0, stars);
    if (spec.mode === 'daily') p.days[spec.id.slice(1)] = { won, guesses: state.guesses, twists: state.twistsUsed };
    this.save();

    if (won) await game.flourish();
    else { this.sound.lose(); if (!spec.story) game.revealAnswers(); await this.stage.tweens.wait(1.1); }
    if (id !== this.screenId) return;
    if (spec.mode === 'daily') { this.dailyDone(spec.id.slice(1)); return; }

    if (!won) {
      const missed = openSides(state).map(i => spec.puzzle.words[i]!).concat(state.phase === 'lost' && !openSides(state).length && spec.puzzle.crown ? [spec.puzzle.crown] : []);
      const why = guessesLeft(state) <= 0 ? 'You ran out of guesses.' : 'No empty row could reach the last word.';
      this.modal(`<h2>The cube holds</h2><p>${why} ${spec.story ? 'The same words will be waiting.' : `Still hidden: <b class="up">${missed.join(', ')}</b>`}</p>
        <div class="row"><button data-a="leave">${spec.mode === 'campaign' ? 'Levels' : 'Title'}</button><button class="main" data-a="again">Try again</button></div>`, {
        leave: () => { this.closeModal(); void (spec.mode === 'campaign' ? this.campaign(locate(spec.level!).chapter) : this.title()); },
        again: () => { this.closeModal(); void this.play(spec.quick ? quickLevel(spec.quick, Math.floor(Math.random() * 2 ** 31)) : spec); },
      }, 'Level lost');
      return;
    }
    const level = spec.level, more = level !== undefined && level < LEVEL_COUNT;
    const newChapter = more && firstClear && locate(level + 1).chapter !== locate(level).chapter;
    const words = [...spec.puzzle.words.filter((w): w is string => !!w), ...(spec.puzzle.crown ? [spec.puzzle.crown] : [])];
    this.modal(`<h2>${level === LEVEL_COUNT && firstClear ? 'The cube is whole' : newChapter ? `${CHAPTERS[locate(level + 1).chapter].name} opens` : 'Solved'}</h2>
      ${this.stars(stars)}
      <p class="found">${words.map(w => `<b class="up">${w}</b>`).join(' ')}</p>
      <ul class="goals"><li class="ok">Solve the cube</li><li class="${underPar ? 'ok' : ''}">Use ${spec.par} guesses or fewer <small>you used ${state.guesses}</small></li><li class="${noHints ? 'ok' : ''}">Take no hints</li></ul>
      <div class="row"><button data-a="leave">${level ? 'Levels' : 'Title'}</button><button class="main" data-a="next">${level ? (more ? 'Next level' : 'Finish') : 'New cube'}</button></div>`, {
      leave: () => { this.closeModal(); void (level ? this.campaign(locate(level).chapter) : this.title()); },
      next: () => {
        this.closeModal();
        if (spec.quick) void this.play(quickLevel(spec.quick, Math.floor(Math.random() * 2 ** 31)));
        else if (newChapter || !more) void this.campaign(locate(more ? level! + 1 : level!).chapter);
        else this.openLevel(level! + 1);
      },
    }, 'Solved');
    for (let i = 0; i < stars; i++) setTimeout(() => this.sound.star(i), 250 + i * 200);
  }

  // ---- Sheets ----

  private help(back?: () => void) {
    const tile = (c: string, m: string) => `<span class="t ${m}">${c}</span>`;
    this.modal(`<h2>How to play</h2>
      <p>Each side of the cube can hide a word. Guess it, and every letter is marked.</p>
      <p class="demo">${tile('T', 'g')}${tile('U', 'x')}${tile('R', 'y')}${tile('N', 'x')} <span>T is in the right place, R belongs somewhere else, U and N are not in the word.</span></p>
      <h3>Turning</h3>
      <p>Each layer holds one row from all four sides. Turn it and those rows move to the next side, where they are <b>marked again for that side's word</b>. One guess can teach you about four words, and a turn can bring an empty row to a side that is full.</p>
      <h3>Locking</h3>
      <p>Solve a word and its layer locks. Pick your rows with that in mind: tap an empty row to type there.</p>
      <h3>Controls</h3>
      <ul><li>Swipe a row sideways, or use the arrows beside it, to turn its layer.</li><li>Swipe below the cube, or tap a chip, to see another side.</li><li>Keyboard: up and down choose a layer, left and right turn it, Shift with left or right changes side, ? gives a hint.</li></ul>
      <div class="row"><button class="main" data-a="close">Got it</button></div>`, { close: () => { this.closeModal(); back?.(); } }, 'How to play');
  }

  private statsSheet() {
    const s = this.profile.stats, cell = (n: string | number, t: string) => `<div><b>${n}</b><small>${t}</small></div>`;
    this.modal(`<h2>Stats</h2><div class="grid">${[
      cell(s.played, 'cubes played'), cell(s.played ? `${Math.round(s.won / s.played * 100)}%` : '-', 'solved'), cell(s.streak, 'win streak'), cell(s.best, 'best streak'),
      cell(this.dayStreak(), 'daily streak'), cell(Object.values(this.profile.days).filter(d => d.won).length, 'daily cubes solved'), cell(s.guesses, 'guesses'), cell(s.twists, 'twists'),
    ].join('')}</div><div class="row"><button class="main" data-a="close">Close</button></div>`, { close: () => this.closeModal() }, 'Stats');
  }

  private settings(back?: () => void) {
    const s = this.profile.settings;
    const toggle = (k: 'sound' | 'music' | 'contrast' | 'motion' | 'ghosts', t: string, d = '') => `<button class="toggle" role="switch" aria-checked="${s[k]}" data-a="toggle" data-k="${k}"><span>${t}${d ? `<small>${d}</small>` : ''}</span><i></i></button>`;
    const draw = () => `<h2>Settings</h2>
      ${toggle('sound', 'Sound effects')}${toggle('music', 'Ambient music')}${toggle('ghosts', 'Show placed letters', 'Known letters appear faintly on the next row')}
      ${toggle('contrast', 'High-contrast marks', 'Orange and blue in place of green and gold')}${toggle('motion', 'Animation')}
      <fieldset><legend>Graphics</legend><div class="choices">${([['auto', 'Automatic'], ['high', 'Maximum'], ['low', 'Battery saver']] as [Quality, string][]).map(([v, t]) => `<button data-a="quality" data-v="${v}" aria-pressed="${s.quality === v}">${t}</button>`).join('')}</div></fieldset>
      <div class="row"><button data-a="reset">Erase progress</button><button class="main" data-a="close">Done</button></div>`;
    const refresh = (focus: string) => { this.save(); this.applySettings(); const sheet = $('.sheet', this.modalEl); sheet.innerHTML = draw(); sheet.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true }); };
    this.modal(draw(), {
      close: () => { this.closeModal(); back?.(); },
      toggle: el => { const k = el.dataset.k as 'sound'; s[k] = !s[k]; refresh(`[data-k="${k}"]`); },
      quality: el => { s.quality = el.dataset.v as Quality; this.stage.setQuality(s.quality); refresh(`[data-v="${s.quality}"]`); },
      reset: () => this.ask('Erase all progress?', 'Stars, words, stats and the saved game go. This cannot be undone.', 'Erase', () => {
        resetAll(); this.profile = loadProfile(); this.chapter = 0; this.applySettings(); void this.title();
      }),
    }, 'Settings');
  }

  private async exportCode() {
    const name = 'quarter-turn.txt';
    try {
      const host = (window as unknown as { claude?: { use?(n: string): Promise<{ save(f: { filename: string; data: Blob }): Promise<unknown> } | null> } }).claude;
      const data = new Blob([this.source], { type: 'text/plain' });
      if (host?.use) {
        const downloads = await host.use('downloads');
        if (downloads) await downloads.save({ filename: name, data }); else this.say('Downloads are not available in this view');
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(data); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { console.warn('Export failed', e); this.say('The file was not saved'); }
  }

  /** Used by automated checks. */
  get debug() { return { game: this.game, stage: this.stage, profile: this.profile, marks: (s: number, l: number) => this.game && rowMarks(this.game.state, s, l), BLANK, play: (spec: LevelSpec) => this.play(spec), campaign: (n: number) => this.campaign(n), campaignLevel }; }
}
