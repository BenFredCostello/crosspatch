import { ALL_TILES_BONUS } from './engine/layout';
import { dialog } from './ui';

export const showHelp = () => dialog(`<h2>How to play</h2>
  <ul class="help">
    <li>Tap a tile, then tap a square. Or drag the tile there.</li>
    <li>To spell a whole word quickly, tap the first square, then tap your letters in order. Tap the arrow to go down instead of across.</li>
    <li>Tap a tile you’ve just placed to take it back.</li>
    <li>The first word covers the star. After that, every word must join on to one already there.</li>
    <li>Tiles go in one straight line, and every word they make has to be a real word.</li>
    <li><span class="key b2L">2L</span><span class="key b3L">3L</span> double or triple that letter.</li>
    <li><span class="key b2W">2W</span><span class="key b3W">3W</span> double or triple the whole word.</li>
    <li>A blank tile can be any letter. It scores nothing.</li>
    <li>Use all 7 tiles in one turn for ${ALL_TILES_BONUS} extra points.</li>
    <li>The game ends when the tiles run out and one of you uses your last one, or when you both pass twice in a row. Tiles you still hold come off your score.</li>
  </ul>
  <button value="" class="btn primary">Got it</button>`);
