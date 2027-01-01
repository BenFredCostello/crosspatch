/** Board size, tile set and bonus squares. Crosspatch's own design. */

export const SIZE = 15;
export const CELLS = SIZE * SIZE;
export const CENTRE = 7 * SIZE + 7;
export const RACK_SIZE = 7;
export const ALL_TILES_BONUS = 40;
export const BLANK = '_';

export type Bonus = '2L' | '3L' | '2W' | '3W';

/** letter: [how many, points] - 98 letters + 2 blanks = 100 tiles */
export const TILES: Record<string, [number, number]> = {
  A: [8, 1], B: [2, 4], C: [3, 3], D: [4, 2], E: [12, 1], F: [2, 4], G: [3, 3],
  H: [3, 3], I: [8, 1], J: [1, 8], K: [1, 5], L: [4, 2], M: [3, 3], N: [6, 1],
  O: [7, 1], P: [2, 3], Q: [1, 10], R: [6, 1], S: [4, 1], T: [6, 1], U: [4, 2],
  V: [2, 5], W: [2, 4], X: [1, 8], Y: [2, 4], Z: [1, 9],
  [BLANK]: [2, 0],
};

export const TOTAL_TILES = Object.values(TILES).reduce((n, [count]) => n + count, 0);

/** One square from each group; the rest are mirrored so the board is symmetrical. */
const SEEDS: Record<Bonus, [number, number][]> = {
  '3W': [[0, 4]],
  '2W': [[1, 7], [2, 2], [4, 6], [7, 7]],
  '3L': [[1, 1], [2, 5], [6, 6]],
  '2L': [[0, 7], [1, 3], [3, 4], [5, 7]],
};

export const BONUSES: ReadonlyMap<number, Bonus> = (() => {
  const map = new Map<number, Bonus>();
  const m = SIZE - 1;
  for (const [bonus, seeds] of Object.entries(SEEDS) as [Bonus, [number, number][]][]) {
    for (const [a, b] of seeds) {
      for (const [r, c] of [[a, b], [b, a]]) {
        for (const [y, x] of [[r, c], [r, m - c], [m - r, c], [m - r, m - c]]) {
          map.set(y * SIZE + x, bonus);
        }
      }
    }
  }
  return map;
})();

export const points = (letter: string): number => TILES[letter]?.[1] ?? 0;
