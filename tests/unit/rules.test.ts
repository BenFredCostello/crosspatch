import { describe, expect, it } from 'vitest';
import { ALL_TILES_BONUS, CELLS, CENTRE, CURRENT, FIRST, setFor, SIZE } from '../../src/engine/layout';
import { applyMove, evaluate as evaluateWith, longestWord, newGame, rackValue, RuleError, type GameState, type Move, type Placement, type Seat } from '../../src/engine/rules';

const at = (row: number, col: number) => row * SIZE + col;
const yes = () => true;
const evaluate = (board: string, tiles: Placement[]) => evaluateWith(board, tiles, CURRENT);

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
  it('has 104 tiles including 2 blanks', () => {
    expect(CURRENT.total).toBe(104);
    expect(CURRENT.tiles._).toEqual([2, 0]);
    const s = newGame(1, seeded());
    expect([s.racks[0].length, s.racks[1].length, s.bag.length, s.turn]).toEqual([7, 7, 90, 1]);
    expect(allTiles(s)).toHaveLength(104);
    expect(setFor(s)).toBe(CURRENT);
  });
  it('has the right bonus squares', () => {
    const half = [
      '...3..L.L..3...', '..l..D...D..l..', '.l..l.....l..l.', '3..L...D...L..3',
      '..l...l.l...l..', '.D...L...L...D.', 'L...l.....l...L',
    ];
    const rows = [...half, '...D.......D...', ...[...half].reverse()];
    const names = { '2L': 'l', '3L': 'L', '2W': 'D', '3W': '3' };
    for (let r = 0; r < SIZE; r++) {
      expect(Array.from({ length: SIZE }, (_, c) => { const b = CURRENT.bonuses.get(at(r, c)); return b ? names[b] : '.'; }).join('')).toBe(rows[r]);
    }
  });
  it('lets a game dealt from the first tile set finish with it', () => {
    const s = game({ racks: ['CATXXXX', 'SXXXXXX'], bag: 'E'.repeat(86) });
    expect(setFor(s)).toBe(FIRST);
    const after = play(s, 0, lay(7, 6, 'across', 'CAT'));
    expect(after.scores[0]).toBe(10); // C was 3, and the centre doubled the word
    expect(setFor(after)).toBe(FIRST);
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
  it('has no bonus on the centre', () => {
    expect(evaluate('.'.repeat(CELLS), lay(7, 6, 'across', 'CAT')).score).toBe(4 + 1 + 1);
  });
  it('applies letter bonuses before word bonuses', () => {
    // Row 1: 2L at col 2, 2W at col 5
    const b = boardWith(lay(2, 3, 'across', 'A'));
    expect(evaluate(b, lay(1, 2, 'across', 'HADE')).words.map((w) => [w.word, w.score]))
      .toEqual([['HADE', (3 * 2 + 1 + 2 + 1) * 2], ['AA', 2]]);
    // Row 0: 3W at col 3, 3L at col 6
    const c = boardWith(lay(1, 4, 'down', 'N'));
    expect(evaluate(c, lay(0, 3, 'across', 'TIEB')).words[0].score).toBe((1 + 1 + 1 + 4 * 3) * 3);
  });
  it('multiplies two word bonuses together', () => {
    // Row 1: 2W at cols 5 and 9
    const b = boardWith(lay(2, 6, 'down', 'A'));
    expect(evaluate(b, lay(1, 5, 'across', 'TEAMS')).words[0].score).toBe((1 + 1 + 1 + 4 + 1) * 4);
  });
  it('counts bonus squares only on the turn they are covered', () => {
    const s1 = play(game({ racks: ['CATERXX', 'SXXXXXX'] }), 0, lay(7, 7, 'across', 'CATER'));
    expect(s1.scores[0]).toBe((4 + 1 + 1 + 1 + 1) * 2); // R on the 2W at col 11
    const s2 = play(s1, 1, lay(7, 12, 'across', 'S'));
    expect(s2.scores[1]).toBe(9);
  });
  it('scores every cross-word, and a shared bonus square in both directions', () => {
    const b = boardWith(lay(3, 5, 'across', 'TEN'));
    // ON goes under E and N. (4,6) is 2L
    const e = evaluate(b, lay(4, 6, 'across', 'ON'));
    expect(e.words.map((w) => [w.word, w.score])).toEqual([['ON', 2 + 2], ['EO', 1 + 2], ['NN', 4]]);
    expect(e.score).toBe(11);
  });
  it('scores a single tile in both directions', () => {
    const b = boardWith(lay(10, 3, 'across', 'A'), lay(11, 4, 'across', 'T'));
    expect(evaluate(b, lay(10, 4, 'across', 'X')).words.map((w) => w.word).sort()).toEqual(['AX', 'XT']);
  });
  it('blanks score 0, now and later, but word bonuses still apply', () => {
    const s1 = play(game({ racks: ['_ATERXX', 'SXXXXXX'] }), 0, lay(7, 7, 'across', 'cATER'));
    expect(s1.scores[0]).toBe((0 + 1 + 1 + 1 + 1) * 2);
    expect(s1.board[at(7, 7)]).toBe('c');
    expect(s1.log[0].words).toEqual(['CATER']);
    expect(play(s1, 1, lay(7, 12, 'across', 'S')).scores[1]).toBe(5);
  });
  it('adds the bonus for using all seven tiles', () => {
    const e = evaluate('.'.repeat(CELLS), lay(7, 1, 'across', 'RETAINS'));
    expect(e.bonus).toBe(ALL_TILES_BONUS);
    expect(e.score).toBe(e.words[0].score + ALL_TILES_BONUS);
    expect(evaluate('.'.repeat(CELLS), lay(7, 2, 'across', 'RETAIN')).bonus).toBe(0);
  });
});

describe('the longest word of a turn', () => {
  it('is the main word, or a longer one it crosses', () => {
    const cat = lay(7, 6, 'across', 'CAT');
    expect(longestWord(boardWith(cat), cat.map((t) => t.cell))).toEqual([at(7, 6), at(7, 7), at(7, 8)]);
    const so = lay(7, 9, 'down', 'SO'); // also makes CATS
    expect(longestWord(boardWith(cat, so), so.map((t) => t.cell)).at(-1)).toBe(at(7, 9));
    const sofa = lay(7, 9, 'down', 'SOFA'); // as long as CATS, but it's the word that was played
    expect(longestWord(boardWith(cat, sofa), sofa.map((t) => t.cell)).at(-1)).toBe(at(10, 9));
    const sofas = lay(7, 9, 'down', 'SOFAS');
    expect(longestWord(boardWith(cat, sofas), sofas.map((t) => t.cell)).at(-1)).toBe(at(11, 9));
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
  it('refills the rack, changes turn and keeps all 104 tiles', () => {
    const fresh = newGame(0, seeded(5));
    const [a, b] = fresh.racks[0];
    const s = play(fresh, 0, [
      { cell: CENTRE, letter: a === '_' ? 'E' : a, blank: a === '_' },
      { cell: CENTRE + 1, letter: b === '_' ? 'E' : b, blank: b === '_' },
    ]);
    expect([s.racks[0].length, s.bag.length, s.turn, s.v]).toEqual([7, 88, 1, 1]);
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
    expect(s.scores).toEqual([56, 49]);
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
    expect(rackValue('QZ_E', CURRENT)).toBe(21);
  });
});
