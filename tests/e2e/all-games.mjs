/** One list of games on all of a player's devices. Runs like full-game.mjs. */
import assert from 'node:assert/strict';
import { lastShared, setUp } from './phones.mjs';

const t = await setUp(4184);
const { base, step } = t;
const newRoom = async (page, name) => {
  await page.goto(`${base}#/new`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Make the game' }).tap();
  const sent = await page.evaluate(() => window.shared.length);
  await page.locator('[data-act=invite]:not([disabled])').tap();
  return (await lastShared(page, sent + 1)).url;
};
const join = async (page, invite, name) => {
  await page.goto(invite);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start playing' }).tap();
  await page.locator('.board').waitFor();
};
const cards = async (page, n) => {
  await page.waitForFunction((n) => document.querySelectorAll('.card').length === n, n, { timeout: 20_000 });
};
let failed = null;
try {
  const [ben, mum, sam] = await Promise.all([t.phone('safari'), t.phone('chrome'), t.phone('chrome')]);
  const first = await newRoom(ben, 'Ben');
  await join(mum, first, 'Mum');

  // Adding the app to an iPhone's home screen, which has storage of its own.
  await ben.goto(`${base}#/`);
  await ben.getByRole('button', { name: 'Add to home screen' }).tap();
  await ben.getByText('Tap the Share button').waitFor();
  const saved = ben.url();
  assert.match(saved, /#\/install\/\w{32}$/);
  const icon = await t.phone('safari', { standalone: true });
  await icon.goto(saved);
  await cards(icon, 1);
  step('the home-screen app opens with the games in it');

  // Games from other links show up in it without reopening it.
  await join(ben, await newRoom(sam, 'Sam'), 'Ben');
  await cards(icon, 2);
  await newRoom(ben, 'Ben');
  await cards(icon, 3);
  await icon.locator('.card', { hasText: 'Sam' }).tap();
  await icon.locator('.board').waitFor();
  await icon.goto('about:blank');
  await icon.goto(saved); // every later launch
  await cards(icon, 3);
  step('games from other links appear in the home-screen app by themselves');

  // A computer that already has a game of its own.
  const computer = await t.phone('chrome');
  await newRoom(computer, 'Ben');
  await ben.goto(`${base}#/`);
  await ben.getByRole('button', { name: 'My private link' }).tap();
  const before = await ben.evaluate(() => window.shared.length);
  await ben.getByRole('button', { name: 'Save my link' }).tap();
  const link = (await lastShared(ben, before + 1)).url;
  await computer.goto(link);
  await Promise.all([computer, ben, icon].map((p) => cards(p, 4)));
  step('a second device joins in, and both lists are combined');

  // The plain home page on a browser with nothing saved.
  const fresh = await t.phone('chrome');
  await fresh.goto(base);
  await fresh.getByRole('button', { name: 'I have a link' }).tap();
  await fresh.getByRole('textbox', { name: 'Link' }).fill(link);
  await fresh.getByRole('button', { name: 'Open it' }).tap();
  await cards(fresh, 4);
  await fresh.goto('about:blank');
  await fresh.goto(base);
  await cards(fresh, 4);
  step('the plain home page works once the link has been opened there');

  await mum.goto(link);
  await mum.getByRole('heading', { name: 'This link is for the other player' }).waitFor();
  await mum.getByRole('link', { name: 'Go to my games' }).tap();
  await cards(mum, 1);
  const stranger = await t.phone('chrome');
  await stranger.goto(link.slice(0, -3) + 'zzz');
  await stranger.getByRole('heading', { name: 'This link doesn’t work' }).waitFor();
  step('it can’t be opened by the other player, or guessed');

  assert.deepEqual(t.pages.flatMap((p) => p.errors), []);
  step('ALL GAMES: ALL PASSED');
} catch (e) {
  failed = e;
  console.error('ALL GAMES FAILED', e, t.pages.map((p) => [p.url().slice(-50), p.errors, p.log.slice(-4)]));
  await Promise.allSettled(t.pages.map((p, i) => t.shot(p, `fail-all-${i}`)));
}
await t.tearDown();
process.exit(failed ? 1 : 0);
