/** Small shared pieces: escaping, pop-ups, messages and the share sheet. */

export const $ = <T extends HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector);

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 || n === -1 ? '' : 's'}`;

const svg = (path: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
export const icons = {
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  shuffle: svg('<path d="M3 7h3c5 0 6 10 11 10h4M3 17h3c2 0 3.300-1.500 4.400-3.500M13.600 10.500C14.700 8.500 15.500 7 17 7h4M18 4l3 3-3 3M18 14l3 3-3 3"/>'),
  recall: svg('<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>'),
  more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"/>'),
  share: svg('<path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/>'),
};

/** Shown with an error, so a screenshot says what went wrong. */
export const reason = (e: unknown) => (e as { code?: string }).code || String(e).slice(0, 80);

let toastTimer = 0;
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const el = $('#toast')!;
  el.textContent = message;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.className = ''; }, Math.max(3500, message.length * 75));
}

/** Opens a pop-up. Resolves with the `value` of the button pressed, or "" if it was closed. */
export function dialog(html: string, setup?: (el: HTMLDialogElement) => void): Promise<string> {
  const el = document.createElement('dialog');
  el.innerHTML = `<form method="dialog">${html}</form>`;
  document.body.append(el);
  setup?.(el);
  el.addEventListener('click', (e) => { if (e.target === el) el.close(''); });
  el.showModal();
  return new Promise((resolve) => {
    el.addEventListener('close', () => { resolve(el.returnValue); el.remove(); });
  });
}
export const closeDialogs = () => document.querySelectorAll('dialog').forEach((d) => d.close(''));

export const confirmBox = async (title: string, text: string, yes: string, danger = false) =>
  (await dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p>
    <button value="yes" class="btn ${danger ? 'danger' : 'primary'}">${esc(yes)}</button>
    <button value="" class="btn">Go back</button>`)) === 'yes';

/** Opens the phone's share sheet. Falls back to copying the message. */
export async function share(text: string, url: string): Promise<void> {
  if (navigator.share) {
    try {
      return await navigator.share({ title: 'Crosspatch', text, url });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  await copy(`${text} ${url}`);
}

export async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied. Now paste it into a message.');
  } catch {
    await dialog(`<h2>Copy this</h2><textarea readonly rows="5">${esc(text)}</textarea><button value="" class="btn primary">Done</button>`,
      (el) => $<HTMLTextAreaElement>('textarea', el)!.select());
  }
}

export function ago(date: Date | undefined): string {
  if (!date) return 'just now';
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return days === 1 ? 'yesterday' : `${days} days ago`;
  return date.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
export const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const site = () => location.href.split('#')[0];
