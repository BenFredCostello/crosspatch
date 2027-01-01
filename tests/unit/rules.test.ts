import { describe, expect, it } from 'vitest';
import { ALL_TILES_BONUS, BONUSES, CELLS, CENTRE, SIZE, TILES, TOTAL_TILES } from '../../src/engine/layout';
import { applyMove, evaluate, newGame, rackValue, RuleError, type GameState, type Move, type Placement, type Seat } from '../../src/engine/rules';

const at = (row: number, col: number) => row * SIZE + col;
const yes = () => true;

/** A small repeatable random source. */
const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** Lays `word` on a line. Lower case means a blank. "." skips a square (one already filled). */
function lay(row: number, col: number, dir: 'across' | 'down', word: string): Placement[] {
  return [...word].flatMap((ch, i) => ch === '.' ? [] : [{
    cell: dir === 'across' ? at(row, col + i) : at(row + i, col),
    letter: ch.toUpperCase(), blank: ch !== ch.toUpperCase(),
  }]);
}
function boardWith(...words: Placement[][]): string {
  const b = Array(CELLS).fill('.');
  for (const t of words.flat()) b[t.cell] = t.blank ? t.letter.toLowerCase() : t.letter;
  return b.join('');
}
const game = (over: Partial<GameState> = {}): GameState => ({ ...newGame(0, seeded()), ...over });
const play = (s: GameState, seat: Seat, tiles: Placement[], ok = yes) =>
  applyMove(s, seat, { type: 'play', tiles }, ok, seeded());
const allTiles = (s: GameState) =>
  [...s.racks[0], ...s.racks[1], ...s.bag, ...[...s.board].filter((c) => c !== '.').map((c) => (c >= 'a' ? '_' : c))].sort().join('');

describe('setup', () => {
  it('has 100 tiles including 2 blanks', () => {
    expect(TOTAL_TILES).toBe(100);
    expect(TILES._[0]).toBe(2);
    const s = newGame(1, seeded());
    expect([s.racks[0].length, s.racks[1].length, s.bag.length, s.turn]).toEqual([7, 7, 86, 1]);
    expect(allTiles(s)).toHaveLength(100);
  });
  it('has a symmetrical bonus layout with a bonus on the centre', () => {
    expect(BONUSES.get(CENTRE)).toBe('2W');
    for (const [cell, bonus] of BONUSES) {
      const r = Math.floor(cell / SIZE), c = cell % SIZE;
      expect(BONUSES.get(at(c, r))).toBe(bonus);
      expect(BONUSES.get(at(14 - r, c))).toBe(bonus);
    }
  });
});

describe('placing tiles', () => {
  const board = boardWith(lay(7, 6, 'across', 'CAT'));
  it('first word must cover the centre', () => {
    expect(() => evaluate('.'.repeat(CELLS), lay(0, 0, 'across', 'CAT'))).toThrow(/star/);
    expect(evaluate('.'.repeat(CELLS), lay(7, 7, 'down', 'CAT')).words[0].word).toBe('CAT');
  });
  it('first word needs two letters', () => {
    expect(() => evaluate('.'.repeat(CELLS), lay(7, 7, 'across', 'A'))).toThrow(/two letters/);
  });
  it('rejects tiles out of line, with gaps, on top of others, or unconnected', () => {
    expect(() => evaluate(board, [...lay(8, 6, 'across', 'A'), ...lay(9, 7, 'across', 'B')])).toThrow(/straight line/);
    expect(() => evaluate(board, lay(8, 6, 'across', 'A..B'))).toThrow(/gap/);
    expect(() => evaluate(board, lay(7, 6, 'across', 'B'))).toThrow(/already/);
    expect(() => evaluate(board, lay(0, 0, 'across', 'DOG'))).toThrow(/touch/);
    expect(() => evaluate(board, [])).toThrow(RuleError);
  });
  it('touching only at a corner is not connected', () => {
    expect(() => evaluate(board, lay(8, 9, 'across', 'ON'))).toThrow(/touch/);
  });
  it('does not join words across the edge of the board', () => {
    const edge = boardWith(lay(3, 13, 'across', 'AB'));
    expect(() => evaluate(edge, lay(4, 0, 'across', 'CD'))).toThrow(/touch/);
  });
  it('fills gaps using tiles already there', () => {
    expect(evaluate(board, lay(6, 7, 'down', 'R.T')).words.map((w) => w.word)).toEqual(['RAT']);
    expect(evaluate(board, lay(7, 4, 'across', 'BO...S')).words[0].word).toBe('BOCATS');
  });
});

describe('scoring', () => {
  it('doubles the first word on the centre', () => {
    // C3 A1 T1, centre doubles the word
    expect(evaluate('.'.repeat(CELLS), lay(7, 6, 'across', 'CAT')).score).toBe(10);
  });
  it('applies letter bonuses before word bonuses', () => {
    // Row 1: 3L at col 1, 2L at col 3. Connects down to a tile at (2,2).
    const b = boardWith(lay(2, 2, 'across', 'A'));
    const e = evaluate(b, lay(1, 1, 'across', 'HAD'));
    expect(e.words.map((w) => [w.word, w.score])).toEqual([['HAD', 9 + 1 + 4], ['AA', 2]]);
    // Row 0: 3W at col 4, 2L at col 7. B8 + I1 + T1 + E1 tripled.
    const c = boardWith(lay(1, 5, 'down', 'N'));
    expect(evaluate(c, lay(0, 4, 'across', 'TIEB')).words[0].score).toBe((1 + 1 + 1 + 8) * 3);
  });
  it('multiplies two word bonuses together', () => {
    // (4,6) and (4,8) are both 2W
    const b = boardWith(lay(5, 7, 'down', 'A'));
    expect(evaluate(b, lay(4, 6, 'across', 'TEA')).words[0].score).toBe(3 * 4);
  });
  it('counts bonus squares only on the turn they are covered', () => {
    const s1 = play(game({ racks: ['CATXXXX', 'SXXXXXX'] }), 0, lay(7, 6, 'across', 'CAT'));
    expect(s1.scores[0]).toBe(10);
    const s2 = play(s1, 1, lay(7, 9, 'across', 'S'));
    expect(s2.scores[1]).toBe(7); // C3 A1 T1, no doubling from the centre; S1 on a fresh 2L
  });
  it('scores every cross-word, and a shared bonus square in both directions', () => {
    const b = boardWith(lay(7, 5, 'across', 'TEN'));
    // ON placed at row 8 under E,N: (8,6) is 3L
    const e = evaluate(b, lay(8, 6, 'across', 'ON'));
    expect(e.words.map((w) => [w.word, w.score])).toEqual([['ON', 3 + 1], ['EO', 1 + 3], ['NN', 2]]);
    expect(e.score).toBe(10);
  });
  it('scores a single tile in both directions', () => {
    const b = boardWith(lay(10, 3, 'across', 'A'), lay(11, 4, 'across', 'T'));
    expect(evaluate(b, lay(10, 4, 'across', 'X')).words.map((w) => w.word).sort()).toEqual(['AX', 'XT']);
  });
  it('blanks score 0, now and later, but word bonuses still apply', () => {
    const s1 = play(game({ racks: ['_ATXXXX', 'SXXXXXX'] }), 0, lay(7, 6, 'across', 'cAT'));
    expect(s1.scores[0]).toBe(4);
    expect(s1.board[at(7, 6)]).toBe('c');
    expect(s1.log[0].words).toEqual(['CAT']);
    expect(play(s1, 1, lay(7, 9, 'across', 'S')).scores[1]).toBe(4); // 0 + 1 + 1, and S on a 2L
  });
  it('adds the bonus for using all seven tiles', () => {
    const e = evaluate('.'.repeat(CELLS), lay(7, 1, 'across', 'RETAINS'));
    expect(e.bonus).toBe(ALL_TILES_BONUS);
    expect(e.score).toBe(e.words[0].score + ALL_TILES_BONUS);
    expect(evaluate('.'.repeat(CELLS), lay(7, 2, 'across', 'RETAIN')).bonus).toBe(0);
  });
});

describe('turns', () => {
  const start = () => game({ racks: ['CATXXXX', 'DOGYYYY'] });
  it('rejects an invalid word without losing the turn', () => {
    const s = start();
    const copy = structuredClone(s);
    expect(() => play(s, 0, lay(7, 6, 'across', 'CAT'), () => false)).toThrow(/CAT isn’t in the word list/);
    expect(s).toEqual(copy);
  });
  it('rejects a play when only a cross-word is invalid', () => {
    const s = { ...start(), board: boardWith(lay(7, 5, 'across', 'TEN')) };
    expect(() => play(s, 0, lay(8, 6, 'across', 'AT'), (w) => w === 'AT')).toThrow(/EA and NT/);
  });
  it('refills the rack, changes turn and keeps all 100 tiles', () => {
    const fresh = newGame(0, seeded(5));
    const [a, b] = fresh.racks[0];
    const s = play(fresh, 0, [
      { cell: CENTRE, letter: a === '_' ? 'E' : a, blank: a === '_' },
      { cell: CENTRE + 1, letter: b === '_' ? 'E' : b, blank: b === '_' },
    ]);
    expect([s.racks[0].length, s.bag.length, s.turn, s.v]).toEqual([7, 84, 1, 1]);
    expect(allTiles(s)).toBe(allTiles(fresh));
  });
  it('rejects playing out of turn or with tiles you don’t have', () => {
    expect(() => play(start(), 1, lay(7, 6, 'across', 'DOG'))).toThrow(/isn’t your turn/);
    expect(() => play(start(), 0, lay(7, 6, 'across', 'DOG'))).toThrow(/don’t have/);
    expect(() => play(start(), 0, lay(7, 6, 'across', 'CaT'))).toThrow(/don’t have/);
  });
});

describe('swapping', () => {
  const swap = (s: GameState, letters: string) => applyMove(s, 0, { type: 'swap', letters }, yes, seeded());
  it('exchanges tiles, uses the turn and keeps the tile count', () => {
    const s = game({ racks: ['QQQABCD', 'XXXXXXX'], bag: 'EEEEEEEEEE' });
    const n = swap(s, 'QQQ');
    expect(n.racks[0]).toBe('ABCDEEE');
    expect([...n.bag].sort().join('')).toBe('EEEEEEEQQQ');
    expect([n.turn, n.scores, n.log[0].count]).toEqual([1, [0, 0], 3]);
    expect(allTiles(n)).toBe(allTiles(s));
  });
  it('needs enough tiles in the bag', () => {
    const s = game({ racks: ['ABCDEFG', 'XXXXXXX'], bag: 'EE' });
    expect(() => swap(s, 'ABC')).toThrow(/up to 2/);
    expect(swap(s, 'AB').racks[0]).toBe('CDEFGEE');
    expect(() => swap({ ...s, bag: '' }, 'A')).toThrow(/no tiles left/);
    expect(() => swap(s, '')).toThrow(/at least one/);
    expect(() => swap(s, 'Z')).toThrow(/don’t have/);
  });
});

describe('ending the game', () => {
  const run = (s: GameState, ...moves: Move[]) =>
    moves.reduce((g, m) => applyMove(g, g.turn, m, yes, seeded()), s);
  const pass: Move = { type: 'pass' };

  it('ends when the bag is empty and a player uses their last tile', () => {
    const s = play(game({ racks: ['CAT', 'QA_'], bag: '', scores: [50, 60] }), 0, lay(7, 6, 'across', 'CAT'));
    expect([s.status, s.endReason, s.deducted]).toEqual(['done', 'out', [0, 11]]);
    expect(s.scores).toEqual([60, 49]);
    expect(s.winner).toBe(0);
  });
  it('does not end while the bag has tiles or the rack isn’t empty', () => {
    expect(play(game({ racks: ['CAT', 'QA'], bag: 'E' }), 0, lay(7, 6, 'across', 'CAT')).status).toBe('active');
    expect(play(game({ racks: ['CATS', 'QA'], bag: '' }), 0, lay(7, 6, 'across', 'CAT')).status).toBe('active');
  });
  it('ends after both players pass twice in a row, taking leftovers off both', () => {
    const s = game({ racks: ['QA', 'B'], scores: [20, 20] });
    expect(run(s, pass, pass, pass).status).toBe('active');
    const done = run(s, pass, pass, pass, pass);
    expect([done.status, done.endReason, done.scores, done.winner]).toEqual(['done', 'passes', [9, 16], 1]);
  });
  it('a swap or a word resets the pass count', () => {
    const s = game({ racks: ['ABCDEFG', 'ABCDEFG'] });
    expect(run(s, pass, pass, pass, { type: 'swap', letters: 'A' }, pass).status).toBe('active');
    expect(run(s, pass, pass, { type: 'play', tiles: lay(7, 6, 'across', 'BAD') }).passes).toBe(0);
  });
  it('can be a draw', () => {
    expect(run(game({ racks: ['A', 'E'], scores: [5, 5] }), pass, pass, pass, pass).winner).toBe('draw');
  });
  it('resigning gives the other player the win, whatever the score', () => {
    const s = run(game({ scores: [99, 1] }), { type: 'resign' });
    expect([s.status, s.winner, s.scores]).toEqual(['done', 1, [99, 1]]);
  });
  it('allows no moves after the end', () => {
    expect(() => run(game(), { type: 'resign' }, pass)).toThrow(/finished/);
  });
  it('values leftover tiles, with blanks worth nothing', () => {
    expect(rackValue('QZ_E')).toBe(20);
  });
});
