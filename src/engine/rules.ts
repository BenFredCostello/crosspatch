/**
 * Crosspatch rules and scoring. Pure functions: no screen, no network, no clock.
 *
 * The board is a 225-character string: "." is empty, "A"-"Z" is a normal tile and
 * "a"-"z" is a blank standing for that letter. Racks and the bag are strings of
 * "A"-"Z" and "_" (an unused blank).
 */
import { ALL_TILES_BONUS, BLANK, CELLS, CENTRE, CURRENT, RACK_SIZE, SIZE, points, setFor, type TileSet } from './layout';

export type Seat = 0 | 1;
export type Pair<T> = [T, T];
export const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);

/** `letter` is "A"-"Z" (for a blank, the letter it stands for). */
export interface Placement { cell: number; letter: string; blank: boolean }

export type Move =
  | { type: 'play'; tiles: Placement[] }
  | { type: 'swap'; letters: string }
  | { type: 'pass' }
  | { type: 'resign' };

export interface LogEntry { seat: Seat; type: Move['type']; words: string[]; score: number; cells: number[]; count: number }

export type EndReason = 'out' | 'passes' | 'resign';

export interface GameState {
  v: number;
  status: 'active' | 'done';
  turn: Seat;
  starter: Seat;
  board: string;
  racks: Pair<string>;
  bag: string;
  scores: Pair<number>;
  /** Passes in a row, by either player. */
  passes: number;
  log: LogEntry[];
  /** Points taken off for leftover tiles when the game ended. */
  deducted: Pair<number>;
  winner: Seat | 'draw' | null;
  endReason: EndReason | null;
}

export interface ScoredWord { word: string; cells: number[]; score: number }
export interface Evaluation { words: ScoredWord[]; bonus: number; score: number }

/** A broken rule. `message` is written to be shown to the player. */
export class RuleError extends Error {}

/** Returns a number from 0 up to (not including) 1. */
export type Random = () => number;

export function shuffle(letters: string, random: Random): string {
  const a = [...letters];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.join('');
}

export function newGame(starter: Seat, random: Random): GameState {
  const all = Object.entries(CURRENT.tiles).map(([letter, [count]]) => letter.repeat(count)).join('');
  const bag = shuffle(all, random);
  return {
    v: 0,
    status: 'active',
    turn: starter,
    starter,
    board: '.'.repeat(CELLS),
    racks: [bag.slice(0, RACK_SIZE), bag.slice(RACK_SIZE, RACK_SIZE * 2)],
    bag: bag.slice(RACK_SIZE * 2),
    scores: [0, 0],
    passes: 0,
    log: [],
    deducted: [0, 0],
    winner: null,
    endReason: null,
  };
}

/** Removes `used` from `rack`, or returns null if the rack doesn't hold them all. */
function takeFrom(rack: string, used: string): string | null {
  const left = [...rack];
  for (const letter of used) {
    const i = left.indexOf(letter);
    if (i < 0) return null;
    left.splice(i, 1);
  }
  return left.join('');
}

export const rackValue = (rack: string, set: TileSet): number => [...rack].reduce((sum, l) => sum + points(l, set), 0);

/** The unbroken run of tiles through `cell`, going across (step 1) or down (step SIZE). */
function runThrough(board: string[], cell: number, step: number): number[] {
  const pos = (c: number) => (step === 1 ? c % SIZE : Math.floor(c / SIZE));
  let start = cell;
  while (pos(start) > 0 && board[start - step] !== '.') start -= step;
  const cells = [start];
  let end = start;
  while (pos(end) < SIZE - 1 && board[end + step] !== '.') cells.push((end += step));
  return cells;
}

/**
 * Checks where the tiles sit and works out the score. Throws RuleError if the
 * position breaks a rule. Doesn't check the dictionary, so it can run as a live preview.
 */
export function evaluate(board: string, tiles: Placement[], set: TileSet): Evaluation {
  if (tiles.length === 0) throw new RuleError('Put some tiles on the board first.');
  if (tiles.length > RACK_SIZE) throw new RuleError('That is too many tiles.');

  const next = [...board];
  for (const { cell, letter, blank } of tiles) {
    if (!Number.isInteger(cell) || cell < 0 || cell >= CELLS || !/^[A-Z]$/.test(letter)) {
      throw new RuleError('That tile can’t go there.');
    }
    if (next[cell] !== '.') throw new RuleError('There is already a tile on that square.');
    next[cell] = blank ? letter.toLowerCase() : letter;
  }

  const placed = new Set(tiles.map((t) => t.cell));
  const sameRow = tiles.every((t) => Math.floor(t.cell / SIZE) === Math.floor(tiles[0].cell / SIZE));
  const sameCol = tiles.every((t) => t.cell % SIZE === tiles[0].cell % SIZE);
  if (!sameRow && !sameCol) throw new RuleError('Tiles need to go in one straight line.');

  const step = sameRow ? 1 : SIZE;
  const main = runThrough(next, tiles[0].cell, step);
  if (!tiles.every((t) => main.includes(t.cell))) throw new RuleError('There is a gap between your tiles.');

  if (/^\.+$/.test(board)) {
    if (!placed.has(CENTRE)) throw new RuleError('The first word needs to cover the star in the middle.');
    if (tiles.length < 2) throw new RuleError('The first word needs at least two letters.');
  } else {
    const touches = tiles.some(({ cell }) => {
      const r = Math.floor(cell / SIZE), c = cell % SIZE;
      return (r > 0 && board[cell - SIZE] !== '.') || (r < SIZE - 1 && board[cell + SIZE] !== '.')
        || (c > 0 && board[cell - 1] !== '.') || (c < SIZE - 1 && board[cell + 1] !== '.');
    });
    if (!touches) throw new RuleError('Your tiles need to touch a word on the board.');
  }

  const runs = [main, ...tiles.map((t) => runThrough(next, t.cell, step === 1 ? SIZE : 1))];
  const words = runs.filter((cells) => cells.length > 1).map((cells) => scoreWord(next, cells, placed, set));
  const bonus = tiles.length === RACK_SIZE ? ALL_TILES_BONUS : 0;
  return { words, bonus, score: words.reduce((sum, w) => sum + w.score, bonus) };
}

/** The squares of the longest word made by placing these tiles. The main word wins a tie. */
export function longestWord(board: string, placed: number[]): number[] {
  const down = placed.length > 1 && placed[0] % SIZE === placed[1] % SIZE;
  const runs = (down ? [SIZE, 1] : [1, SIZE]).flatMap((step) => placed.map((cell) => runThrough([...board], cell, step)));
  return runs.reduce((best, run) => (run.length > best.length ? run : best), []);
}

/** Bonus squares only count under tiles placed this turn. */
function scoreWord(board: string[], cells: number[], placed: Set<number>, set: TileSet): ScoredWord {
  let sum = 0;
  let times = 1;
  for (const cell of cells) {
    let value = points(board[cell], set); // lower case (a blank) is worth 0
    const bonus = placed.has(cell) ? set.bonuses.get(cell) : undefined;
    if (bonus === '2L') value *= 2;
    if (bonus === '3L') value *= 3;
    if (bonus === '2W') times *= 2;
    if (bonus === '3W') times *= 3;
    sum += value;
  }
  return { word: cells.map((c) => board[c]).join('').toUpperCase(), cells, score: sum * times };
}

const invalidWordMessage = (bad: string[]): string =>
  bad.length === 1
    ? `${bad[0]} isn’t in the word list. It’s still your turn, so try another word.`
    : `${bad.slice(0, -1).join(', ')} and ${bad[bad.length - 1]} aren’t in the word list. It’s still your turn, so try another word.`;

/** Plays one turn and returns the new state. Throws RuleError, changing nothing, if it isn't allowed. */
export function applyMove(
  state: GameState, seat: Seat, move: Move, isWord: (word: string) => boolean, random: Random,
): GameState {
  if (state.status !== 'active') throw new RuleError('This game has finished.');
  if (state.turn !== seat) throw new RuleError('It isn’t your turn yet.');

  const next: GameState = {
    ...state,
    v: state.v + 1,
    turn: other(seat),
    racks: [...state.racks],
    scores: [...state.scores],
    log: [...state.log],
  };
  const entry: LogEntry = { seat, type: move.type, words: [], score: 0, cells: [], count: 0 };
  next.log.push(entry);

  switch (move.type) {
    case 'play': {
      const used = move.tiles.map((t) => (t.blank ? BLANK : t.letter)).join('');
      const left = takeFrom(state.racks[seat], used);
      if (left === null) throw new RuleError('You don’t have those tiles.');
      const { words, score } = evaluate(state.board, move.tiles, setFor(state));
      const bad = [...new Set(words.map((w) => w.word).filter((w) => !isWord(w)))];
      if (bad.length) throw new RuleError(invalidWordMessage(bad));

      const board = [...state.board];
      for (const t of move.tiles) board[t.cell] = t.blank ? t.letter.toLowerCase() : t.letter;
      next.board = board.join('');
      next.racks[seat] = left + state.bag.slice(0, used.length);
      next.bag = state.bag.slice(used.length);
      next.scores[seat] += score;
      next.passes = 0;
      Object.assign(entry, {
        words: words.map((w) => w.word), score, cells: move.tiles.map((t) => t.cell), count: used.length,
      });
      if (next.racks[seat] === '') finish(next, 'out');
      return next;
    }
    case 'swap': {
      const n = move.letters.length;
      if (n === 0) throw new RuleError('Choose at least one tile to swap.');
      if (n > state.bag.length) {
        throw new RuleError(state.bag.length === 0
          ? 'There are no tiles left to swap with.'
          : `You can only swap up to ${state.bag.length} now, because that’s all that is left.`);
      }
      const left = takeFrom(state.racks[seat], move.letters);
      if (left === null) throw new RuleError('You don’t have those tiles.');
      // New tiles come out before the old ones go in, so you can't draw your own back.
      next.racks[seat] = left + state.bag.slice(0, n);
      next.bag = shuffle(state.bag.slice(n) + move.letters, random);
      next.passes = 0;
      entry.count = n;
      return next;
    }
    case 'pass':
      next.passes = state.passes + 1;
      if (next.passes >= 4) finish(next, 'passes'); // both players, twice each
      return next;
    case 'resign':
      next.status = 'done';
      next.endReason = 'resign';
      next.winner = other(seat);
      return next;
  }
}

function finish(state: GameState, reason: EndReason): void {
  state.status = 'done';
  state.endReason = reason;
  const set = setFor(state);
  state.deducted = [rackValue(state.racks[0], set), rackValue(state.racks[1], set)];
  state.scores = [state.scores[0] - state.deducted[0], state.scores[1] - state.deducted[1]];
  const [a, b] = state.scores;
  state.winner = a === b ? 'draw' : a > b ? 0 : 1;
}
