/** Board size, tile sets and bonus squares. */

export const SIZE = 15;
export const CELLS = SIZE * SIZE;
export const CENTRE = 7 * SIZE + 7;
export const RACK_SIZE = 7;
export const ALL_TILES_BONUS = 35;
export const BLANK = '_';

export type Bonus = '2L' | '3L' | '2W' | '3W';

/** The tiles a game is dealt from, what they're worth, and the bonus squares that go with them. */
export interface TileSet {
  /** letter: [how many, points] */
  tiles: Record<string, [number, number]>;
  total: number;
  bonuses: ReadonlyMap<number, Bonus>;
}

/** `seeds` has one square from each group. The rest are mirrored so the board is symmetrical. */
function tileSet(tiles: TileSet['tiles'], seeds: Record<Bonus, [number, number][]>): TileSet {
  const bonuses = new Map<number, Bonus>();
  const m = SIZE - 1;
  for (const [bonus, squares] of Object.entries(seeds) as [Bonus, [number, number][]][]) {
    for (const [a, b] of squares) {
      for (const [r, c] of [[a, b], [b, a]]) {
        for (const [y, x] of [[r, c], [r, m - c], [m - r, c], [m - r, m - c]]) bonuses.set(y * SIZE + x, bonus);
      }
    }
  }
  return { tiles, total: Object.values(tiles).reduce((n, [count]) => n + count, 0), bonuses };
}

/** Used for every new game. 104 tiles. The centre square has no bonus. */
export const CURRENT = tileSet({
  A: [9, 1], B: [2, 4], C: [2, 4], D: [5, 2], E: [13, 1], F: [2, 4], G: [3, 3],
  H: [4, 3], I: [8, 1], J: [1, 10], K: [1, 5], L: [4, 2], M: [2, 4], N: [5, 2],
  O: [8, 1], P: [2, 4], Q: [1, 10], R: [6, 1], S: [5, 1], T: [7, 1], U: [4, 2],
  V: [2, 5], W: [2, 4], X: [1, 8], Y: [2, 3], Z: [1, 10],
  [BLANK]: [2, 0],
}, {
  '3W': [[0, 3]],
  '2W': [[1, 5], [3, 7]],
  '3L': [[0, 6], [3, 3], [5, 5]],
  '2L': [[1, 2], [2, 4], [4, 6]],
});

/** The first version's set, kept so that games started with it finish with it. 100 tiles. */
export const FIRST = tileSet({
  A: [8, 1], B: [2, 4], C: [3, 3], D: [4, 2], E: [12, 1], F: [2, 4], G: [3, 3],
  H: [3, 3], I: [8, 1], J: [1, 8], K: [1, 5], L: [4, 2], M: [3, 3], N: [6, 1],
  O: [7, 1], P: [2, 3], Q: [1, 10], R: [6, 1], S: [4, 1], T: [6, 1], U: [4, 2],
  V: [2, 5], W: [2, 4], X: [1, 8], Y: [2, 4], Z: [1, 9],
  [BLANK]: [2, 0],
}, {
  '3W': [[0, 4]],
  '2W': [[1, 7], [2, 2], [4, 6], [7, 7]],
  '3L': [[1, 1], [2, 5], [6, 6]],
  '2L': [[0, 7], [1, 3], [3, 4], [5, 7]],
});

/** No tile ever leaves a game, so the number of tiles in it shows which set it was dealt from. */
export function setFor(game: { board: string; racks: readonly string[]; bag: string }): TileSet {
  const count = game.board.replace(/\./g, '').length + game.racks.join('').length + game.bag.length;
  return count === FIRST.total ? FIRST : CURRENT;
}

/** Points for a tile. Lower case (a blank on the board) and "_" are worth 0. */
export const points = (letter: string, set: TileSet): number => set.tiles[letter]?.[1] ?? 0;
