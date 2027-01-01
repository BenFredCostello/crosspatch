/** Shared by the browser tests: serves the built site and opens phone-sized browsers. */
import { mkdirSync } from 'node:fs';
import { chromium, devices, webkit } from 'playwright';
import { preview } from 'vite';

export async function setUp(port) {
  const shots = process.env.SHOTS ?? 'test-results';
  mkdirSync(shots, { recursive: true });
  const site = await preview({ preview: { port, strictPort: true }, logLevel: 'error' });
  const [safari, chrome] = await Promise.all([webkit.launch(), chromium.launch()]);
  const pages = [];
  return {
    base: `http://localhost:${port}/`,
    pages,
    step: (s) => console.log(`[${(performance.now() / 1000).toFixed(1)}s] ${s}`),
    shot: (page, name) => page.screenshot({ path: `${shots}/${name}.png` }),
    async phone(kind, { device, standalone = false, width, height } = {}) {
      const d = devices[device ?? (kind === 'safari' ? 'iPhone 13' : 'Pixel 7')];
      const ctx = await (kind === 'safari' ? safari : chrome).newContext({ ...d, ...(width ? { viewport: { width, height } } : {}) });
      await ctx.addInitScript((standalone) => {
        window.shared = [];
        navigator.share = async (d) => { window.shared.push(d); };
        if (standalone) Object.defineProperty(navigator, 'standalone', { value: true });
      }, standalone);
      const page = await ctx.newPage();
      page.errors = [];
      page.on('pageerror', (e) => page.errors.push(String(e)));
      page.setDefaultTimeout(10_000);
      pages.push(page);
      return page;
    },
    tearDown: () => Promise.allSettled([safari.close(), chrome.close(), site.close()]),
  };
}

/** What the share sheet was last asked to send. */
export async function lastShared(page, count = 1) {
  await page.waitForFunction((n) => window.shared.length >= n, count);
  return page.evaluate(() => window.shared.at(-1));
}

/** Starts a game on one phone and joins it on another. Returns the invite link. */
export async function startAndJoin(ben, mum, base, { shot } = {}) {
  await ben.goto(base);
  await shot?.(ben, '01-welcome');
  await ben.getByRole('button', { name: 'New game' }).tap();
  await ben.getByLabel('Your name').fill('Ben');
  await ben.getByRole('button', { name: 'Make the game' }).tap();
  await ben.locator('[data-act=invite]:not([disabled])').tap();
  const invite = (await lastShared(ben)).url;
  await shot?.(ben, '02-invite');
  await mum.goto(invite);
  await mum.getByLabel('Your name').fill('Mum');
  await shot?.(mum, '03-join');
  await mum.getByRole('button', { name: 'Start playing' }).tap();
  await mum.locator('.board').waitFor();
  await ben.getByText('Mum has joined').waitFor();
  await ben.getByRole('link', { name: 'Take the first turn' }).tap();
  await ben.locator('.score.active', { hasText: 'Your turn' }).waitFor();
  return invite;
}
export const more = async (page, label) => {
  await page.locator('[data-do=more]').tap();
  await page.getByRole('button', { name: label }).tap();
};
