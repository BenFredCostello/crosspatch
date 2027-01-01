/**
 * Plays a whole game between two phone-sized browsers against the local Firebase emulators.
 * Before running: build with VITE_EMULATOR=1, and start the auth and firestore emulators.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { lastShared, more, setUp, startAndJoin } from './phones.mjs';

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { evaluate } = await vite.ssrLoadModule('/src/engine/rules.ts');
const { CURRENT } = await vite.ssrLoadModule('/src/engine/layout.ts');
const t = await setUp(4178);
const { step, shot } = t;
const known = new Set(readFileSync('words/base-words.txt', 'utf8').toUpperCase().split('\n'));
const words = [...known].filter((w) => w.length > 1 && w.length < 8);

/** Finds the best-scoring legal play. */
function solve(board, rack) {
  const blanks = [...rack].filter((c) => c === '_').length;
  const empty = !/[A-Za-z]/.test(board);
  let best = null;
  for (let line = 0; line < 30; line++) {
    const cells = Array.from({ length: 15 }, (_, i) => (line < 15 ? line * 15 + i : i * 15 + line - 15));
    const on = cells.map((c) => board[c].toUpperCase());
    const near = cells.some((c) => [c, c - 15, c + 15, c - 1, c + 1].some((n) => board[n] && board[n] !== '.'));
    if (empty ? line !== 7 : !near) continue;
    const have = {};
    for (const ch of [...rack, ...on]) have[ch] = (have[ch] ?? 0) + 1;
    for (const w of words) {
      let missing = 0; const need = {};
      for (const ch of w) { need[ch] = (need[ch] ?? 0) + 1; if (need[ch] > (have[ch] ?? 0)) missing++; }
      if (missing > blanks) continue;
      for (let s = 0; s + w.length <= 15; s++) {
        if ((on[s - 1] ?? '.') !== '.' || (on[s + w.length] ?? '.') !== '.') continue;
        const left = [...rack]; const tiles = []; let ok = true;
        for (let i = 0; i < w.length && ok; i++) {
          if (on[s + i] !== '.') { ok = on[s + i] === w[i]; continue; }
          let k = left.indexOf(w[i]); const blank = k < 0; if (blank) k = left.indexOf('_');
          if (k < 0) ok = false; else { left.splice(k, 1); tiles.push({ cell: cells[s + i], letter: w[i], blank }); }
        }
        if (!ok || !tiles.length) continue;
        try {
          const e = evaluate(board, tiles, CURRENT);
          if ((!best || e.score > best.score) && e.words.every((x) => known.has(x.word))) best = { tiles, score: e.score, word: w };
        } catch { /* illegal spot */ }
      }
    }
  }
  return best;
}

const [ben, mum] = await Promise.all([t.phone('safari'), t.phone('chrome')]);
const text = (page, sel) => page.locator(sel).innerText();
const read = (page) => page.evaluate(() => ({
  board: [...document.querySelectorAll('.board > .cell')].map((c) => {
    if (!c.classList.contains('tile') || c.classList.contains('mine')) return '.';
    const l = c.firstChild.textContent; return c.classList.contains('blank') ? l.toLowerCase() : l;
  }).join(''),
  rack: [...document.querySelectorAll('.dock > .rack [data-tile]')].map((t) => t.firstChild?.textContent ?? '_').join(''),
  scores: [...document.querySelectorAll('.pts')].map((p) => Number(p.textContent)),
  bag: Number(document.querySelector('.bag b').textContent),
}));
const myTurn = (page) => page.locator('.score.active .turn', { hasText: 'Your turn' }).waitFor();
const finished = (page) => page.locator('.result').count();
const rackTile = (page, letter) => page.locator('.dock > .rack [data-tile]').and(
  letter === '_' ? page.getByLabel('Blank tile') : page.locator(`[aria-label^="${letter},"]`)).first();

async function putTile(page, t, drag) {
  const tile = rackTile(page, t.blank ? '_' : t.letter);
  const cell = page.locator(`.cell[data-cell="${t.cell}"]`);
  if (drag) {
    await cell.evaluate((c) => { c.closest('.board').getAnimations().forEach((a) => a.finish()); c.scrollIntoView({ block: 'center', inline: 'center' }); });
    const a = await tile.boundingBox(), b = await cell.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 4, { steps: 4 });
    await page.mouse.up();
  } else {
    await tile.tap();
    await cell.tap();
  }
  if (t.blank) await page.locator(`.letters button[value="${t.letter}"]`).tap();
  await page.locator(`.cell.mine[data-cell="${t.cell}"]`).waitFor();
}

let failed = null;
try {
  // ---------- Starting and joining ----------
  await startAndJoin(ben, mum, t.base, { shot });
  step('both players are in the game');

  // ---------- Errors don't cost a turn ----------
  const first = await read(ben);
  const bad = [...first.rack.replace(/_/g, '')].flatMap((a, i, r) => r.filter((_, j) => j !== i).map((b) => a + b)).find((w) => !known.has(w) && !['QI', 'ZA', 'OK', 'EW'].includes(w));
  await putTile(ben, { cell: 112, letter: bad[0] });
  await putTile(ben, { cell: 113, letter: bad[1] }, true);
  await ben.locator('.hint .wrong', { hasText: `${bad} isn’t in the word list` }).waitFor();
  assert.equal(await ben.locator('.cell.wrong').count(), 2);
  await shot(ben, '04-preview');
  await ben.locator('[data-do=play]').tap();
  await ben.locator('#toast.error', { hasText: `${bad} isn’t in the word list` }).waitFor();
  await shot(ben, '05-not-a-word');
  await myTurn(ben);
  await ben.locator('[data-do=recall]').tap();
  assert.equal((await read(ben)).rack.length, 7);
  await ben.locator('[data-do=shuffle]').tap();
  step(`"${bad}" rejected, turn kept`);

  // ---------- The game ----------
  let turns = 0, plays = 0, tabsDone = false, offlineDone = false;
  const players = [[ben, 'Ben'], [mum, 'Mum']];
  for (; turns < 90; turns++) {
    const [page, who] = players[turns % 2];
    const [rival] = players[(turns + 1) % 2];
    if (await finished(page)) break;
    await page.locator('.result, .score.active .turn:has-text("Your turn")').first().waitFor();
    if (await finished(page)) break;
    const s = await read(page);
    let trying = null;
    const move = turns === 3 ? null : solve(s.board, s.rack);
    if (!move) {
      if (s.bag >= 2) {
        await more(page, 'Swap tiles');
        for (const i of [0, 1]) await page.locator('dialog [data-swap]').nth(i).tap();
        if (turns === 3) await shot(page, '06-swap');
        await page.getByRole('button', { name: 'Swap 2 tiles' }).tap();
      } else {
        await more(page, 'Pass this turn');
        await page.getByRole('button', { name: 'Pass', exact: true }).tap();
      }
    } else {
      plays++;
      // Trying out words while it's the other player's turn.
      if (turns === 2) {
        const r = await read(rival);
        trying = solve(r.board, r.rack);
        if (trying) {
          for (const [i, t] of trying.tiles.entries()) await putTile(rival, t, i % 2 === 1);
          await rival.locator('.hint', { hasText: `✓ ` }).waitFor();
          assert.match(await text(rival, '.hint'), new RegExp(`: ${trying.score} point`));
          assert.equal(await rival.locator('[data-do=play]').count(), 0);
          await shot(rival, '19-trying');
          await rival.reload();
          await rival.locator('.cell.mine').first().waitFor();
        }
      } else if (turns === 5) { // on a square that's about to be used
        trying = { tiles: [{ cell: move.tiles[0].cell, letter: (await read(rival)).rack.replace(/_/g, '')[0] }] };
        await putTile(rival, trying.tiles[0]);
      }
      for (const [i, t] of move.tiles.entries()) await putTile(page, t, (turns + i) % 2 === 1);
      assert.match(await text(page, '[data-do=play]'), new RegExp(`Play ${move.score}$`));
      if (turns === 4) {
        // Refreshing keeps the tiles where they were put.
        await page.reload();
        await page.locator('.cell.mine').first().waitFor();
        assert.equal(await page.locator('.cell.mine').count(), move.tiles.length);
        step('refreshed with tiles placed, and they stayed put');
      }
      if (!tabsDone && turns > 5) {
        // The same move, sent from two tabs at once.
        tabsDone = true;
        const tab = await page.context().newPage();
        await tab.goto(page.url());
        await tab.locator('.cell.mine').first().waitFor();
        await Promise.all([page, tab].map((p) => p.evaluate(() => document.querySelector('[data-do=play]').click())));
        await tab.locator('[data-do=tell], .result').first().waitFor();
        await tab.close();
        step('same move sent from two tabs');
      } else if (!offlineDone && turns > 8 && page === mum) {
        offlineDone = true;
        await page.context().setOffline(true);
        await page.locator('[data-do=play]').tap();
        await shot(page, '07-offline');
        await page.waitForTimeout(1500);
        assert.equal(await page.locator('.cell.mine').count(), move.tiles.length);
        await page.context().setOffline(false);
        // It either goes through by itself or asks for another try.
        await page.locator('[data-do=tell], #toast.error.show').first().waitFor({ timeout: 30_000 });
        if (!(await page.locator('[data-do=tell]').count())) await page.locator('[data-do=play]').tap();
        step('move made while offline went through after reconnecting');
      } else {
        // A double tap.
        await page.evaluate(() => { const b = document.querySelector('[data-do=play]'); b.click(); document.querySelector('[data-do=play]').click(); });
      }
    }
    await page.locator('[data-do=tell]').first().waitFor({ timeout: 15_000 });
    if (trying) {
      await rival.locator('.score.active .turn', { hasText: 'Your turn' }).waitFor();
      const covered = trying.tiles.some((t) => move.tiles.some((m) => m.cell === t.cell));
      assert.equal(await rival.locator('.cell.mine').count(), covered ? 0 : trying.tiles.length);
      if (covered) await rival.locator('#toast', { hasText: 'used one of your squares' }).waitFor();
      else await rival.locator('[data-do=recall]').tap();
      step(`tried out a word while waiting, and it ${covered ? 'came back when its square was used' : 'stayed put'}`);
    }
    if (turns === 0) {
      await page.locator('[data-do=tell]').tap();
      const sent = await lastShared(page, page === ben ? 2 : 1);
      assert.match(sent.text, /your turn/i);
      await shot(page, '08-tell');
    }
    if (move) {
      const after = await read(page);
      await rival.locator('.badge').getByText(String(move.score), { exact: true }).waitFor();
      if (!(await finished(page))) assert.equal(after.scores[0], s.scores[0] + move.score, `${who}'s score after ${move.word}`);
    }
    if (turns === 7 || turns === 12) { await Promise.all([page.reload(), rival.reload()]); await Promise.all([ben, mum].map((p) => p.locator('.board').waitFor())); step(`both refreshed after turn ${turns + 1}`); }
    if (turns === 13) { await shot(ben, '09-midgame-ben'); await shot(mum, '10-midgame-mum'); await mum.locator('[data-do=zoom]').tap(); await shot(mum, '11-zoomed'); await mum.locator('[data-do=zoom]').tap(); }
  }
  await Promise.all([ben, mum].map((p) => p.locator('.result').waitFor()));
  const [b, m] = [await read(ben), await read(mum)];
  assert.equal(b.board, m.board);
  assert.deepEqual(b.scores, [...m.scores].reverse());
  assert.ok(tabsDone && offlineDone);
  step(`game finished after ${turns} turns (${plays} words): Ben ${b.scores[0]}, Mum ${b.scores[1]}. "${(await text(ben, '.result')).replace(/\s+/g, ' ')}"`);
  await shot(ben, '12-finished-ben'); await shot(mum, '13-finished-mum');

  // The saved record has exactly one entry per turn taken.
  await more(ben, 'Moves so far');
  await ben.locator('.log li').first().waitFor();
  assert.equal(await ben.locator('.log li').count(), turns);
  await ben.getByRole('button', { name: 'Close' }).tap();
  step('no turn was lost or counted twice');

  // ---------- Rematch ----------
  await Promise.all([ben, mum].map((p) => p.locator('[data-act=rematch]').tap()));
  await Promise.all([ben, mum].map((p) => p.waitForURL(/-r1$/)));
  await myTurn(mum); // Ben started the last one
  assert.equal(ben.url(), mum.url());
  step('both pressed Rematch and landed in the same game');

  for (const p of [ben, mum]) assert.deepEqual(p.errors, []);
  step('FULL GAME: ALL PASSED');
} catch (e) {
  failed = e;
  await Promise.allSettled([shot(ben, 'fail-ben'), shot(mum, 'fail-mum')]);
  console.error(e, ben.errors, mum.errors, ben.log, mum.log);
}
await Promise.allSettled([t.tearDown(), vite.close()]);
process.exit(failed ? 1 : 0);
