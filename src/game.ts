/** The game screen: board, rack, dragging and tapping, and sending moves. */
import { capital, gamesIn, hasJoined, linkForThem, theirName, type Room } from './app';
import { BLANK, CELLS, CENTRE, CURRENT, points, RACK_SIZE, setFor, SIZE, type TileSet } from './engine/layout';
import { evaluate, other, RuleError, type GameState, type LogEntry, type Move, type Placement, type ScoredWord, type Seat } from './engine/rules';
import { showHelp } from './help';
import { reconnect, rematchId, StaleError, submitMove, type GameDoc } from './store';
import { $, confirmBox, dialog, esc, icons, plural, share, toast } from './ui';
import { loadWords } from './words';

/** One of our own tiles. `cell` is null while it's on the rack. `as` is the letter chosen for a blank. */
interface Tile { ch: string; cell: number | null; as: string | null }

/** A tile being dragged. `target` is the square it will land on. */
interface Drag {
  tile: Tile; el: HTMLElement; touch: boolean; startX: number; startY: number; x: number; y: number;
  ghost: HTMLElement | null; target: number | null; scroll: number;
}

/** How far above the finger a dragged tile floats, so the square under it can be seen. */
const LIFT = 50;

const BONUS_LABELS = { '2L': 'DL', '3L': 'TL', '2W': 'DW', '3W': 'TW' };
const BONUS_NAMES = { '2L': 'double letter', '3L': 'triple letter', '2W': 'double word', '3W': 'triple word' };

export function resultText(g: GameState, seat: Seat, name: string): string {
  if (g.endReason === 'resign') return g.winner === seat ? `You won. ${capital(name)} resigned` : 'You resigned';
  return g.winner === 'draw' ? 'It’s a draw' : g.winner === seat ? 'You won!' : `${capital(name)} won`;
}

function describe(e: LogEntry, seat: Seat, name: string): string {
  const who = e.seat === seat ? 'You' : capital(name);
  if (e.type === 'play') return `${who} played ${e.words[0]} for ${plural(e.score, 'point')}`;
  if (e.type === 'swap') return `${who} swapped ${plural(e.count, 'tile')}`;
  return `${who} ${e.type === 'pass' ? 'passed' : 'resigned'}`;
}

export class GameScreen {
  private room!: Room;
  private g!: GameDoc;
  private tiles: Tile[] = [];
  private version = -1;
  private set: TileSet = CURRENT;
  /** Checks a word. Null until the word list has loaded. */
  private isWord: ((word: string) => boolean) | null = null;
  private selected: Tile | null = null;
  /** The square the next tapped letter goes on, and which way the word runs. */
  private cursor: { cell: number; down: boolean } | null = null;
  private zoom = false;
  /** The version being replaced while a move is on its way, otherwise null. */
  private sending: number | null = null;
  private slow = false;
  private drag: Drag | null = null;
  private justDragged = false;
  private stop = new AbortController();

  constructor(private app: HTMLElement, private roomId: string, private id: string, private go: (h: string, replace?: boolean) => void) {
    const on = { signal: this.stop.signal };
    app.addEventListener('click', (e) => this.click(e), on);
    app.addEventListener('pointerdown', (e) => this.dragStart(e), on);
    window.addEventListener('pointermove', (e) => this.dragMove(e), on);
    window.addEventListener('pointerup', (e) => this.dragEnd(e), on);
    // Without this, Chrome takes a quick drag for a flick and then ignores the next tap.
    window.addEventListener('touchmove', (e) => { if (this.drag?.ghost && e.cancelable) e.preventDefault(); }, { ...on, passive: false });
    window.addEventListener('pointercancel', () => this.dragCancel(), on);
    loadWords().then((isWord) => {
      this.isWord = isWord;
      if (this.g && !this.drag && !this.stop.signal.aborted) this.render();
    }, () => {}); // without it, words are still checked when they're played
  }
  close(): void {
    this.dragCancel();
    this.stop.abort();
    document.body.classList.remove('playing');
  }

  get isSending() { return this.sending !== null; }
  get inProgress() { return this.isSending || this.tiles.some((t) => t.cell !== null); }
  private get seat() { return this.room.m.seat; }
  private get myTurn() { return this.g.status === 'active' && this.g.turn === this.seat; }
  private get name() { return theirName(this.room); }
  private get placed(): Placement[] {
    return this.tiles.filter((t) => t.cell !== null)
      .map((t) => ({ cell: t.cell!, letter: t.as ?? t.ch, blank: t.ch === BLANK }))
      .sort((a, b) => a.cell - b.cell);
  }

  /** New data has arrived. */
  update(room: Room): void {
    this.room = room;
    if (this.id === 'latest') {
      const games = gamesIn(room);
      const latest = games.find(([, g]) => g.status === 'active') ?? games[0];
      if (latest) return this.go(`#/g/${this.roomId}/${latest[0]}`, true);
    }
    const g = room.view!.games.get(this.id);
    if (!g) {
      this.app.innerHTML = '<main class="page"><h1>Game not found</h1><a class="btn primary big" href="#/">All games</a></main>';
      return;
    }
    this.g = g;
    this.set = setFor(g);
    if (g.v !== this.version) this.syncTiles();
    if (this.sending !== null && g.v > this.sending) this.sending = null;
    if (!this.drag?.ghost) this.render();
  }

  // ---------- Our tiles ----------

  private get storageKey() { return `crosspatch:tiles:${this.id}`; }

  /** Matches our tiles to the saved rack, keeping the order the player had them in. */
  private syncTiles(): void {
    this.dragCancel();
    let saved: { v: number; tiles: Tile[] } | null = null;
    try { saved = JSON.parse(localStorage.getItem(this.storageKey) ?? 'null'); } catch { /* start afresh */ }
    const before = this.version >= 0 ? this.tiles : saved?.tiles ?? [];
    const keepPlaces = this.version < 0 && saved?.v === this.g.v && this.myTurn;
    const left = [...this.g.racks[this.seat]];
    const next: Tile[] = [];
    for (const t of before) {
      const i = left.indexOf(t.ch);
      if (i < 0) continue;
      left.splice(i, 1);
      next.push(keepPlaces ? t : { ch: t.ch, cell: null, as: null });
    }
    this.tiles = [...next, ...left.map((ch) => ({ ch, cell: null, as: null }))];
    this.version = this.g.v;
    this.selected = null;
    this.cursor = null;
    this.save();
  }
  private save(): void {
    if (this.g.status === 'done') localStorage.removeItem(this.storageKey);
    else localStorage.setItem(this.storageKey, JSON.stringify({ v: this.version, tiles: this.tiles }));
  }
  private changed(): void { this.save(); this.render(); }

  private async place(tile: Tile, cell: number): Promise<void> {
    if (this.taken(cell)) return this.render();
    if (tile.ch === BLANK && !tile.as) {
      const version = this.version;
      const letter = await dialog(`<h2>Which letter?</h2><div class="letters">${[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
        .map((l) => `<button value="${l}">${l}</button>`).join('')}</div><button value="" class="btn">Go back</button>`);
      if (!letter || version !== this.version || this.stop.signal.aborted) return;
      tile.as = letter;
    }
    tile.cell = cell;
    this.selected = null;
    this.changed();
  }
  private recall(tile: Tile): void { tile.cell = null; tile.as = null; }

  /** How the tiles on the board would score now, and any words that aren't allowed. */
  private preview(): { score: number; words: string[]; bad: ScoredWord[] } | { problem: string } {
    try {
      const { score, words } = evaluate(this.g.board, this.placed, this.set);
      return { score, words: words.map((w) => w.word), bad: this.isWord ? words.filter((w) => !this.isWord!(w.word)) : [] };
    } catch (e) {
      return { problem: (e as Error).message };
    }
  }

  // ---------- Drawing ----------

  private render(): void {
    const { g, seat, name } = this;
    const scroller = $('.board-scroll', this.app);
    const scroll = [scroller?.scrollLeft ?? 0, scroller?.scrollTop ?? 0];
    const last = g.log[g.log.length - 1];
    const active = g.status === 'active';
    document.body.classList.add('playing');

    const score = (s: Seat, label: string, turn: string) =>
      `<div class="score ${active && g.turn === s ? 'active' : ''}"><span class="name">${esc(label)}</span><span class="pts">${g.scores[s]}</span>
        <span class="turn">${active && g.turn === s ? esc(turn) : ''}</span></div>`;

    this.app.innerHTML = `<main class="game">
      <header>
        <a class="icon" href="#/" aria-label="All games">${icons.back}</a>
        ${score(seat, 'You', 'Your turn')}
        ${score(other(seat), capital(name), hasJoined(this.room) ? 'Their turn' : 'Not here yet')}
        <div class="bag"><b>${g.bag.length}</b><span>tiles left</span></div>
      </header>
      <p class="last">${last ? esc(describe(last, seat, name)) : this.myTurn ? 'You go first' : `${esc(capital(name))} goes first`}</p>
      <div class="board-area"><div class="board-scroll ${this.zoom ? 'zoom' : ''}"><div class="board" role="group" aria-label="Board">${this.cells(last)}</div></div></div>
      <div class="hint"><span>${this.hint()}</span><button class="zoom-btn" data-do="zoom">${this.zoom ? 'Zoom out' : 'Zoom in'}</button></div>
      <div class="dock">${active ? `<div class="rack" role="group" aria-label="Your tiles">${this.rack()}</div>` : ''}
      ${active ? this.buttons() : this.result()}</div></main>`;
    const after = $('.board-scroll', this.app)!;
    [after.scrollLeft, after.scrollTop] = scroll;
  }

  private cells(last: LogEntry | undefined): string {
    const mine = new Map(this.tiles.flatMap((t, i) => (t.cell === null ? [] : [[t.cell, i] as const])));
    const preview = this.preview();
    const wrong = new Set('bad' in preview ? preview.bad.flatMap((w) => w.cells) : []);
    const fresh = new Set(last?.type === 'play' ? last.cells : []);
    let html = '';
    for (let c = 0; c < CELLS; c++) {
      const where = `row ${Math.floor(c / SIZE) + 1}, column ${(c % SIZE) + 1}`;
      const ch = this.g.board[c];
      const i = mine.get(c);
      const arrow = this.cursor?.cell === c ? (this.cursor.down ? '↓' : '→') : '';
      if (ch !== '.') {
        // Tiles next to each other are drawn joined up.
        const filled = (on: boolean, n: number) => on && this.g.board[n] !== '.';
        const joins = [[filled(c >= SIZE, c - SIZE), 'n'], [filled(c % SIZE < SIZE - 1, c + 1), 'e'],
          [filled(c < CELLS - SIZE, c + SIZE), 's'], [filled(c % SIZE > 0, c - 1), 'w']]
          .filter(([on]) => on).map(([, side]) => `j${side}`).join(' ');
        html += `<div class="cell tile ${joins} ${fresh.has(c) ? 'fresh' : ''} ${ch >= 'a' ? 'blank' : ''}" data-cell="${c}" role="img" aria-label="${ch.toUpperCase()}, ${where}">${ch.toUpperCase()}<sub>${points(ch, this.set) || ''}</sub></div>`;
      } else if (i !== undefined) {
        const t = this.tiles[i];
        const letter = t.as ?? t.ch;
        html += `<button class="cell tile mine ${t.as ? 'blank' : ''} ${wrong.has(c) ? 'wrong' : ''}" data-tile="${i}" data-cell="${c}" aria-label="Your ${letter}, ${where}. Tap to take back">${letter}<sub>${points(t.ch, this.set) || ''}</sub></button>`;
      } else {
        const b = this.set.bonuses.get(c);
        html += `<button class="cell ${b ? `b${b}` : ''} ${c === CENTRE ? 'centre' : ''} ${arrow ? 'cursor' : ''}" data-cell="${c}" tabindex="-1" aria-label="${arrow ? 'Next letter goes here, ' : ''}${c === CENTRE ? 'Centre star, ' : ''}${b ? `${BONUS_NAMES[b]}, ` : ''}${where}">${arrow || (c === CENTRE ? '★' : b ? BONUS_LABELS[b] : '')}</button>`;
      }
    }
    return html;
  }

  private rack(): string {
    let html = '';
    for (let i = 0; i < RACK_SIZE; i++) {
      const t = this.tiles[i];
      html += t && t.cell === null
        ? `<button class="tile ${t === this.selected ? 'selected' : ''}" data-tile="${i}" aria-pressed="${t === this.selected}" aria-label="${t.ch === BLANK ? 'Blank tile' : `${t.ch}, ${plural(points(t.ch, this.set), 'point')}`}">${t.ch === BLANK ? '' : `${t.ch}<sub>${points(t.ch, this.set)}</sub>`}</button>`
        : `<div class="slot" data-slot="${i}"></div>`;
    }
    return html;
  }

  private hint(): string {
    if (this.g.status === 'done') return 'Game finished';
    if (this.sending !== null) return this.slow ? 'Still sending. Keep this page open.' : 'Sending your move…';
    if (!this.myTurn) return hasJoined(this.room) ? `Waiting for ${esc(this.name)}` : 'Waiting for them to join';
    if (this.selected) return this.selected.ch === BLANK ? 'This can be any letter. Tap a square.' : 'Now tap a square';
    const placed = this.placed;
    if (this.cursor && !placed.length) return 'Tap your letters in order. Tap the arrow to turn it.';
    if (!placed.length) return 'Tap a tile, then tap a square';
    const p = this.preview();
    if ('problem' in p) return esc(p.problem);
    if (p.bad.length) {
      const bad = [...new Set(p.bad.map((w) => w.word))];
      return `<b class="wrong">${bad.join(', ')} ${bad.length === 1 ? 'isn’t' : 'aren’t'} in the word list</b>`;
    }
    const more = p.words.length - 1;
    return `<b>${this.isWord ? '✓ ' : ''}${p.words[0]}${more ? ` + ${more} more` : ''}: ${plural(p.score, 'point')}</b>`;
  }

  private buttons(): string {
    const button = (act: string, icon: string, label: string, off = false) =>
      `<button class="act" data-do="${act}" ${off ? 'disabled' : ''}>${icon}<span>${label}</span></button>`;
    const busy = this.sending !== null;
    if (!this.myTurn) {
      return `<div class="actions">${button('shuffle', icons.shuffle, 'Shuffle')}${button('more', icons.more, 'More')}
        <button class="btn primary" data-do="tell">${hasJoined(this.room) ? `Tell ${esc(this.name)} it’s their turn` : 'Send the invite'}</button></div>`;
    }
    const p = this.preview();
    const score = 'score' in p && !p.bad.length ? ` ${p.score}` : '';
    return `<div class="actions">${button('shuffle', icons.shuffle, 'Shuffle', busy)}
      ${button('recall', icons.recall, 'Take back', busy || !this.placed.length)}${button('more', icons.more, 'More', busy)}
      <button class="btn primary ${score ? '' : 'faded'}" data-do="play" ${busy ? 'disabled' : ''}>${busy ? 'Sending…' : `Play${score}`}</button></div>`;
  }

  private result(): string {
    const { g, seat, name } = this;
    const off = ([[seat, 'You'], [other(seat), capital(name)]] as [Seat, string][])
      .filter(([s]) => g.deducted[s] > 0).map(([s, who]) => `${who} lost ${plural(g.deducted[s], 'point')} for leftover tiles.`);
    return `<section class="result"><h2>${esc(resultText(g, seat, name))}</h2>
      <p>${g.endReason === 'passes' ? 'You both passed twice. ' : ''}${esc(off.join(' '))}</p>
      <div class="actions"><button class="btn primary" data-act="rematch" data-room="${this.roomId}" data-game="${this.id}">${this.room.view!.games.has(rematchId(this.id)) ? 'Open rematch' : 'Rematch'}</button>
      <button class="btn" data-do="tell">Tell ${esc(name)}</button><button class="act" data-do="more">${icons.more}<span>More</span></button></div></section>`;
  }

  // ---------- Tapping ----------

  private click(e: MouseEvent): void {
    if (!this.g) return;
    const el = (e.target as Element).closest<HTMLElement>('[data-do],[data-tile],[data-cell]');
    if (!el) return;
    if (el.dataset.do) return void this.action(el.dataset.do);
    if (this.justDragged || !this.myTurn || this.sending !== null) return;
    if (el.dataset.tile) {
      const tile = this.tiles[Number(el.dataset.tile)];
      if (tile.cell !== null) {
        if (this.cursor) this.cursor.cell = tile.cell; // so the next letter replaces it
        this.recall(tile);
        return this.changed();
      }
      if (this.cursor) return void this.placeAtCursor(tile);
      this.selected = this.selected === tile ? null : tile;
      return this.render();
    }
    const cell = Number(el.dataset.cell);
    if (this.selected) return void this.place(this.selected, cell);
    if (this.g.board[cell] !== '.') return;
    if (this.cursor?.cell === cell) this.cursor.down = !this.cursor.down;
    else this.cursor = { cell, down: this.likelyDown(cell) };
    this.render();
  }

  private taken(cell: number, except?: Tile): boolean {
    return this.g.board[cell] !== '.' || this.tiles.some((t) => t.cell === cell && t !== except);
  }

  /** Guesses which way a word starting here runs: on from the tile before it, otherwise across. */
  private likelyDown(cell: number): boolean {
    const left = cell % SIZE > 0 && this.taken(cell - 1);
    const above = cell >= SIZE && this.taken(cell - SIZE);
    return above && !left;
  }

  private async placeAtCursor(tile: Tile): Promise<void> {
    const at = this.cursor!;
    await this.place(tile, at.cell);
    if (tile.cell !== at.cell) return; // no letter was chosen for a blank
    // Move on to the next empty square, or stop at the edge of the board.
    let { cell } = at;
    do {
      const edge = at.down ? cell >= CELLS - SIZE : cell % SIZE === SIZE - 1;
      cell = edge ? -1 : cell + (at.down ? SIZE : 1);
    } while (cell >= 0 && this.taken(cell));
    this.cursor = cell < 0 ? null : { cell, down: at.down };
    this.render();
  }

  private async action(act: string): Promise<void> {
    switch (act) {
      case 'zoom': {
        this.zoom = !this.zoom;
        this.render();
        const s = $('.board-scroll', this.app)!;
        s.scrollTo((s.scrollWidth - s.clientWidth) / 2, (s.scrollHeight - s.clientHeight) / 2);
        return;
      }
      case 'shuffle': {
        const before = this.tiles.map((t) => t.ch).join('');
        for (let tries = 0; tries < 5; tries++) {
          for (let i = this.tiles.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [this.tiles[i], this.tiles[j]] = [this.tiles[j], this.tiles[i]];
          }
          if (this.tiles.map((t) => t.ch).join('') !== before) break;
        }
        return this.changed();
      }
      case 'recall':
        this.tiles.forEach((t) => this.recall(t));
        this.selected = null;
        this.cursor = null;
        return this.changed();
      case 'tell': return this.tell();
      case 'more': return this.more();
      case 'play': return this.send({ type: 'play', tiles: this.placed });
    }
  }

  private tell(): Promise<void> {
    const { g, seat } = this;
    const last = g.log[g.log.length - 1];
    const link = linkForThem(this.room, this.id);
    if (!hasJoined(this.room)) return share('Let’s play Crosspatch! Tap this link to join my game.', link);
    const text = g.status === 'done' ? 'Our Crosspatch game has finished. Tap to see the final score.'
      : last?.seat === seat && last.type === 'play' ? `I played ${last.words[0]} for ${plural(last.score, 'point')}. It’s your turn in Crosspatch!`
        : 'It’s your turn in Crosspatch!';
    return share(text, link);
  }

  private async more(): Promise<void> {
    const version = this.version;
    const turn = this.myTurn && this.sending === null;
    const pick = await dialog(`<h2>More</h2>
      ${turn ? `<button class="btn" value="swap" ${this.g.bag ? '' : 'disabled'}>Swap tiles</button><button class="btn" value="pass">Pass this turn</button>` : ''}
      <button class="btn" value="log">Moves so far</button><button class="btn" value="help">How to play</button>
      ${turn ? '<button class="btn danger-text" value="resign">Resign</button>' : ''}
      <button class="btn primary" value="">Back to the game</button>`);
    if (pick === 'help') return void showHelp();
    if (pick === 'log') {
      const rows = this.g.log.map((e) => `<li>${esc(describe(e, this.seat, this.name))}${e.words.length > 1 ? ` <small>(also ${e.words.slice(1).join(', ')})</small>` : ''}</li>`);
      return void dialog(`<h2>Moves so far</h2>${rows.length ? `<ol class="log" reversed>${rows.reverse().join('')}</ol>` : '<p>No moves yet.</p>'}<button value="" class="btn primary">Close</button>`);
    }
    if (version !== this.version) return;
    if (pick === 'swap') return this.swap();
    if (pick === 'pass' && await confirmBox('Pass this turn?',
      this.g.passes === 3 ? 'You’ve both been passing, so this will end the game.' : 'You won’t score anything. If you both pass twice in a row, the game ends.', 'Pass')) {
      return this.send({ type: 'pass' });
    }
    if (pick === 'resign' && await confirmBox('Resign?', `The game ends now and ${this.name} wins.`, 'Resign', true)) return this.send({ type: 'resign' });
  }

  private async swap(): Promise<void> {
    const version = this.version;
    let letters = '';
    const max = this.g.bag.length;
    const ok = await dialog(`<h2>Swap tiles</h2><p>Tap the tiles you want to swap. This uses your turn.${max < RACK_SIZE ? ` You can swap up to ${max}.` : ''}</p>
      <div class="rack">${this.tiles.map((t) => `<button type="button" class="tile" data-swap="${t.ch}" aria-pressed="false" aria-label="${t.ch === BLANK ? 'Blank tile' : t.ch}">${t.ch === BLANK ? '' : `${t.ch}<sub>${points(t.ch, this.set)}</sub>`}</button>`).join('')}</div>
      <button value="yes" class="btn primary" disabled>Swap</button><button value="" class="btn">Go back</button>`, (el) => {
      el.addEventListener('click', (e) => {
        const tile = (e.target as Element).closest<HTMLElement>('[data-swap]');
        if (!tile) return;
        tile.setAttribute('aria-pressed', String(tile.classList.toggle('selected')));
        letters = [...el.querySelectorAll<HTMLElement>('.selected')].map((t) => t.dataset.swap).join('');
        const yes = $<HTMLButtonElement>('[value=yes]', el)!;
        yes.disabled = !letters || letters.length > max;
        yes.textContent = letters ? `Swap ${plural(letters.length, 'tile')}` : 'Swap';
      });
    });
    if (ok && letters && version === this.version) return this.send({ type: 'swap', letters });
  }

  // ---------- Sending a move ----------

  private async send(move: Move): Promise<void> {
    if (this.sending !== null || !this.myTurn) return;
    const version = this.version;
    try {
      if (move.type === 'play') evaluate(this.g.board, move.tiles, this.set); // quick answer before any loading
    } catch (e) {
      return toast((e as Error).message, 'error');
    }
    this.sending = version;
    this.slow = false;
    this.selected = null;
    this.cursor = null;
    this.render();
    const slowTimer = setTimeout(() => { this.slow = true; if (this.sending !== null && !this.stop.signal.aborted) this.render(); }, 6000);
    try {
      const isWord = move.type === 'play' ? await loadWords() : () => true;
      await submitMove(this.room.m, this.id, version, move, isWord);
      // Saved. The live update normally arrives first. If it's late, reconnect to fetch it.
      if (this.sending !== null) setTimeout(() => { if (this.sending !== null && !this.stop.signal.aborted) void reconnect(); }, 4000);
    } catch (e) {
      if (this.version !== version) return; // it was saved after all
      this.sending = null;
      if (e instanceof RuleError) toast(e.message, 'error');
      else if (e instanceof StaleError) { toast('This game has moved on. Here’s the latest.'); void reconnect(); } else {
        console.error(e);
        toast('Your move wasn’t sent. Your tiles are still here. Check your internet connection, then try again.', 'error');
      }
      if (!this.stop.signal.aborted) this.render();
    } finally {
      clearTimeout(slowTimer);
    }
  }

  // ---------- Dragging ----------

  private dragStart(e: PointerEvent): void {
    this.justDragged = false; // a new touch, so its click is a real one
    const el = (e.target as Element).closest<HTMLElement>('[data-tile]');
    if (!el || !this.g || e.button !== 0 || this.drag || this.sending !== null) return;
    this.drag = {
      tile: this.tiles[Number(el.dataset.tile)], el, touch: e.pointerType !== 'mouse',
      startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, ghost: null, target: null, scroll: 0,
    };
  }

  private dragMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    [d.x, d.y] = [e.clientX, e.clientY];
    if (!d.ghost) {
      if (Math.hypot(d.x - d.startX, d.y - d.startY) < 7) return;
      d.ghost = d.el.cloneNode(true) as HTMLElement;
      d.ghost.className = `tile ghost ${d.tile.as ? 'blank' : ''}`;
      document.body.append(d.ghost);
      d.el.classList.add('lifted');
      if (this.zoom) d.scroll = window.setInterval(() => this.scrollAtEdge(), 16);
    }
    this.dragUpdate();
  }

  /** Moves the floating tile and marks the square it will land on. */
  private dragUpdate(): void {
    const d = this.drag!;
    const y = d.y - (d.touch ? LIFT : 0);
    const before = d.target;
    d.target = this.targetAt(d.x, y);
    // Over the board the tile shrinks to about the size of a square, so it doesn't hide what's around it.
    const board = $('.board', this.app)!.getBoundingClientRect();
    const scale = d.target === null ? 1 : Math.min(1, ((board.width / SIZE) * 1.3) / d.ghost!.offsetWidth);
    d.ghost!.style.transform = `translate(${d.x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
    d.ghost!.classList.toggle('over', d.target !== null);
    if (d.target === before) return;
    const mark = (cell: number | null, on: boolean) => {
      const el = cell === null ? null : $(`.cell[data-cell="${cell}"]`, this.app);
      if (!el) return;
      el.classList.toggle('target', on);
      if (on) el.dataset.letter = d.tile.as ?? (d.tile.ch === BLANK ? '?' : d.tile.ch);
    };
    mark(before, false);
    mark(d.target, true);
  }

  /**
   * The nearest empty square to a point, if it's over the board and it's our turn. It holds on to
   * the current square until the tile is clearly closer to another, so a wobble doesn't move it.
   */
  private targetAt(x: number, y: number): number | null {
    const d = this.drag!;
    const rack = $('.rack', this.app)?.getBoundingClientRect();
    if (!this.myTurn || (rack && d.y >= rack.top)) return null;
    const view = $('.board-scroll', this.app)!.getBoundingClientRect();
    const board = $('.board', this.app)!.getBoundingClientRect();
    const size = board.width / SIZE;
    if (x < view.left - size || x > view.right + size || y < view.top - size || y > view.bottom + size) return null;
    const away = (cell: number) =>
      Math.hypot(x - board.left - ((cell % SIZE) + 0.5) * size, y - board.top - (Math.floor(cell / SIZE) + 0.5) * size) / size;
    let best: number | null = null;
    let bestAway = 1.7; // squares
    for (let cell = 0; cell < CELLS; cell++) {
      const distance = away(cell);
      if (distance < bestAway && !this.taken(cell, d.tile)) [best, bestAway] = [cell, distance];
    }
    return d.target !== null && best !== null && away(d.target) < bestAway + 0.3 ? d.target : best;
  }

  /** When zoomed in, holding a tile near the edge of the board moves the board along. */
  private scrollAtEdge(): void {
    const d = this.drag;
    const el = $('.board-scroll', this.app);
    if (!d?.ghost || !el || d.target === null) return;
    const view = el.getBoundingClientRect();
    const y = d.y - (d.touch ? LIFT : 0);
    const push = (at: number, from: number, to: number) => (at < from + 32 ? -6 : at > to - 32 ? 6 : 0);
    const before = [el.scrollLeft, el.scrollTop];
    el.scrollBy(push(d.x, view.left, view.right), push(y, view.top, view.bottom));
    if (before[0] !== el.scrollLeft || before[1] !== el.scrollTop) this.dragUpdate();
  }

  private dragEnd(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    if (!d.ghost) { this.drag = null; return; } // it was a tap, so click() deals with it
    const cell = d.target; // where it was last shown, even if lifting the finger moved it slightly
    const bounds = $('.rack', this.app)?.getBoundingClientRect();
    let slot: number | null = null;
    if (bounds && e.clientY >= bounds.top) {
      slot = Math.max(0, Math.min(this.tiles.length - 1, Math.floor(((e.clientX - bounds.left) / bounds.width) * RACK_SIZE)));
    }
    this.dragCancel();
    this.justDragged = true; // ignore the click the browser sends after a drag
    setTimeout(() => { this.justDragged = false; }, 60);
    this.drop(d.tile, cell, slot);
  }

  private drop(tile: Tile, cell: number | null, slot: number | null): void {
    this.selected = null;
    this.cursor = null;
    if (cell !== null && cell !== tile.cell) return void this.place(tile, cell).then(() => this.render());
    if (slot !== null) {
      this.recall(tile);
      this.tiles.splice(this.tiles.indexOf(tile), 1);
      this.tiles.splice(slot, 0, tile);
      return this.changed();
    }
    this.render();
  }

  private dragCancel(): void {
    clearInterval(this.drag?.scroll);
    this.drag?.ghost?.remove();
    this.drag?.el.classList.remove('lifted');
    this.app.querySelectorAll('.target').forEach((c) => c.classList.remove('target'));
    this.drag = null;
  }
}
