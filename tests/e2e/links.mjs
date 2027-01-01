/** Links, rejoining, home screen, passing and resigning. Runs against the emulators, like full-game.mjs. */
import assert from 'node:assert/strict';
import { joinOnBadConnection, lastShared, more, setUp, startAndJoin } from './phones.mjs';

const t = await setUp(4179);
const { base, step, shot } = t;
let failed = null;
try {
  const badConnection = joinOnBadConnection(t);
  badConnection.catch(() => {}); // reported below
  const [ben, mum] = await Promise.all([t.phone('safari'), t.phone('chrome')]);
  const invite = await startAndJoin(ben, mum, base);

  // Invite opened by mistake on the sender's own phone.
  const game = ben.url();
  await ben.goto(invite);
  await ben.getByRole('heading', { name: 'This link is for the other player' }).waitFor();
  await ben.goto(game);

  // Private link on a new phone.
  await ben.goto(`${base}#/`);
  await ben.getByRole('button', { name: 'My private link' }).tap();
  await ben.getByRole('button', { name: 'Save my link' }).tap();
  const all = (await lastShared(ben, 2)).url;
  assert.match(all, /#\/me\/\w{32}$/);
  // The older kind, for one game. Links already sent have to keep working.
  const mine = await ben.evaluate((base) => { const [{ room, key }] = JSON.parse(localStorage.getItem('crosspatch:rooms')); return `${base}#/t/${room}/${key}`; }, base);
  const newPhone = await t.phone('chrome');
  await newPhone.goto(mine);
  await newPhone.locator('#toast', { hasText: 'Welcome back, Ben' }).waitFor();
  await newPhone.locator('.rack [data-tile]').nth(6).waitFor();
  step('private link works on a new phone');

  // Dragging with a finger: the tile stays centred on it, snaps to a square, and ignores a wobble on release.
  const touch = await newPhone.context().newCDPSession(newPhone);
  const middle = async (sel) => { const b = await newPhone.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const finger = (type, x, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  for (const [slot, cell] of [[0, 112], [1, 0], [2, 224], [3, 14]]) { // the centre and three corners
    const [x, y] = await middle(`.dock > .rack [data-tile="${slot}"]`);
    await newPhone.locator(`.cell[data-cell="${cell}"]`).evaluate((c) => { c.closest('.board').getAnimations().forEach((a) => a.finish()); c.scrollIntoView({ block: 'center', inline: 'center' }); });
    const [cx, cy] = await middle(`.cell[data-cell="${cell}"]`);
    await finger('touchStart', x, y);
    for (let i = 1; i <= 6; i++) await finger('touchMove', x + ((cx - x) * i) / 6, y + ((cy - y) * i) / 6);
    await finger('touchMove', cx + (cx < 200 ? 15 : -15), cy);
    await newPhone.locator(`.cell.target[data-cell="${cell}"]`).waitFor({ timeout: 2000 });
    const held = await newPhone.locator('.ghost').boundingBox();
    assert.ok(Math.hypot(held.x + held.width / 2 - cx - (cx < 200 ? 15 : -15), held.y + held.height / 2 - cy) < 1.5, 'tile is centred on the finger');
    const off = await newPhone.locator('.ghost').evaluate((g) => {
      const text = document.createRange();
      text.selectNode(g.firstChild);
      const [l, t] = [text.getBoundingClientRect(), g.getBoundingClientRect()];
      return Math.max(Math.abs(l.x + l.width / 2 - t.x - t.width / 2), Math.abs(l.y + l.height / 2 - t.y - t.height / 2));
    });
    assert.ok(off < 4, `the letter is in the middle of the tile (${off}px off)`);
    if (slot === 0) await shot(newPhone, '16-dragging');
    await finger('touchEnd');
    const choose = newPhone.locator('.letters button[value="E"]');
    if (await newPhone.locator(`.dock > .rack [data-tile="${slot}"][aria-label="Blank tile"]`).count()) await choose.tap();
    await newPhone.locator(`.cell.mine[data-cell="${cell}"]`).waitFor({ timeout: 2000 });
  }
  await newPhone.locator('.board-scroll.zoom').waitFor({ timeout: 2000 });
  await shot(newPhone, '18-auto-zoom');
  await newPhone.locator('[data-do=recall]').tap();
  await newPhone.locator('.cell.mine').waitFor({ state: 'detached', timeout: 2000 }); // the first tap after a drag works
  assert.equal(await newPhone.locator('.board-scroll.zoom').count(), 0, 'zooms back out');
  step('dragging with a finger is accurate, and the board zooms in and out by itself');

  // Tap a square, turn the arrow, then tap letters. They skip nothing and run down.
  await newPhone.locator('.cell[data-cell="97"]').tap();
  await newPhone.locator('.cell.cursor[data-cell="97"]', { hasText: '→' }).tap();
  await newPhone.locator('.cell.cursor[data-cell="97"]', { hasText: '↓' }).waitFor();
  for (let i = 0; i < 3; i++) {
    await newPhone.locator('.dock > .rack [data-tile]').first().tap();
    const letters = newPhone.locator('.letters button[value="E"]');
    if (await letters.count()) await letters.tap();
    await newPhone.locator(`.cell.mine[data-cell="${97 + i * 15}"]`).waitFor({ timeout: 2000 });
  }
  await newPhone.locator('.cell.cursor[data-cell="142"]').waitFor();
  await newPhone.waitForTimeout(300);
  assert.ok(await newPhone.evaluate(() => {
    const v = document.querySelector('.board-scroll').getBoundingClientRect();
    return [...document.querySelectorAll('.cell.mine, .cell.cursor')].every((c) => { const b = c.getBoundingClientRect(); return b.left >= v.left && b.right <= v.right && b.top >= v.top && b.bottom <= v.bottom; });
  }), 'the word and the next square are in view');
  await shot(newPhone, '17-arrow');
  // Taking tiles back one at a time: still zoomed until the last one.
  await newPhone.locator('.cell.mine').first().tap();
  assert.equal(await newPhone.locator('.board-scroll.zoom').count(), 1);
  await newPhone.locator('.cell.mine').first().tap();
  await newPhone.locator('.cell.mine').first().tap();
  await newPhone.locator('.board-scroll:not(.zoom)').waitFor({ timeout: 2000 });
  step('tapping a square then letters spells a word');

  // Strangers.
  const stranger = await t.phone('chrome');
  await stranger.goto(game);
  await stranger.getByRole('heading', { name: 'Who’s playing?' }).waitFor();
  await stranger.goto('about:blank');
  await stranger.goto(mine.slice(0, -3) + 'zzz');
  await stranger.getByRole('heading', { name: 'This link doesn’t work' }).waitFor();
  step('strangers are kept out');

  // An iPhone home-screen app starts with empty storage and opens the address it was saved from.
  await ben.getByRole('button', { name: 'Add to home screen' }).tap();
  await ben.getByText('Tap the Share button').waitFor();
  assert.equal(await ben.locator('link[rel=manifest]').count(), 0);
  assert.equal(await mum.locator('link[rel=manifest]').count(), 1);
  await shot(ben, '15-install-iphone');
  const icon = await t.phone('safari', { standalone: true });
  await icon.goto(ben.url());
  await icon.getByRole('heading', { name: 'Current games' }).waitFor();
  await icon.locator('.card', { hasText: 'Your turn' }).waitFor();
  await icon.goto('about:blank');
  await icon.goto(ben.url()); // every later launch
  await icon.locator('.card', { hasText: 'Your turn' }).waitFor();
  step('iPhone home-screen app signs itself in');

  // The browser forgot the anonymous sign-in but kept the saved link.
  await mum.goto('about:blank');
  await mum.goto(base + 'icon-192.png');
  await mum.evaluate(async () => {
    for (const d of await indexedDB.databases()) await new Promise((r) => { const q = indexedDB.deleteDatabase(d.name); q.onsuccess = q.onerror = q.onblocked = r; });
  });
  await mum.goto(game);
  await mum.locator('.rack [data-tile]').nth(6).waitFor();
  step('lost sign-in repairs itself');

  // Both pass twice. Two phones for the same player also stay in step.
  for (let i = 0; i < 4; i++) {
    const page = i % 2 ? mum : newPhone;
    await page.locator('.score.active', { hasText: 'Your turn' }).waitFor();
    await more(page, 'Pass this turn');
    if (i === 3) await page.getByText('this will end the game').waitFor();
    await page.getByRole('button', { name: 'Pass', exact: true }).tap();
    await page.locator('[data-do=tell]').waitFor();
  }
  await Promise.all([newPhone, mum].map((p) => p.getByText('You both passed twice').waitFor()));
  step('passing twice each ends the game');

  // Rematch from the home list, then resign.
  await mum.goto(`${base}#/`);
  await mum.getByRole('heading', { name: 'Finished games' }).waitFor();
  await shot(mum, '14-home');
  await mum.getByRole('button', { name: 'Rematch' }).tap();
  await mum.locator('.score.active', { hasText: 'Your turn' }).waitFor();
  await more(mum, 'Resign');
  await mum.getByRole('button', { name: 'Resign', exact: true }).tap();
  await mum.getByRole('heading', { name: 'You resigned' }).waitFor();
  await icon.locator('.card', { hasText: 'Mum resigned' }).waitFor();
  step('resigning ends the game on both phones');

  // A new game with the same person needs no new link, and doesn't rely on Firebase's write stream,
  // which can stall after a dropped connection.
  await icon.route('**/Write/channel**', (r) => r.abort());
  await icon.getByRole('button', { name: 'New game' }).tap();
  await icon.getByRole('button', { name: 'Mum', exact: true }).tap();
  await icon.locator('.score.active', { hasText: 'Your turn' }).waitFor();
  await mum.goto(`${base}#/`);
  await mum.locator('.card', { hasText: 'Ben’s turn' }).waitFor();
  step('a new game appears on the other phone by itself');

  await badConnection;

  // Nothing overflows or is cut off on small phones.
  const errors = t.pages.flatMap((p) => p.errors);
  await Promise.all(t.pages.map((p) => p.close())); // frees connections
  for (const [width, height] of [[320, 480], [375, 553], [390, 664], [412, 730]]) {
    const p = await t.phone('safari', { width, height });
    await p.goto(mine);
    await p.locator('.board').waitFor();
    await p.waitForTimeout(100);
    const size = await p.evaluate(() => ({
      sideways: document.documentElement.scrollWidth - innerWidth,
      bottom: document.querySelector('.game > :last-child').getBoundingClientRect().bottom - innerHeight,
      board: Math.round(document.querySelector('.board').getBoundingClientRect().width),
    }));
    assert.ok(size.sideways <= 0 && size.bottom <= 0, `${width}x${height}: ${JSON.stringify(size)}`);
    await shot(p, `size-${width}`);
    errors.push(...p.errors);
    await p.close();
    step(`fits ${width}x${height} (board ${size.board}px)`);
  }
  assert.deepEqual(errors, []);
  step('LINKS: ALL PASSED');
} catch (e) {
  failed = e;
  console.error('LINKS FAILED', e, t.pages.map((p) => [p.errors, p.log]));
  await Promise.allSettled(t.pages.map((p, i) => shot(p, `fail-links-${i}`)));
}
await t.tearDown();
process.exit(failed ? 1 : 0);
