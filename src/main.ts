import '@fontsource/atkinson-hyperlegible/latin-400.css';
import '@fontsource/atkinson-hyperlegible/latin-700.css';
import './style.css';
import { capital, gamesIn, hasJoined, inviteReady, linkForThem, onData, privateLink, retryFailed, rooms, theirName, watchAll, type Room } from './app';
import { GameScreen, resultText } from './game';
import { showHelp } from './help';
import { createRoom, joinRoom, membership, openPlayer, playerId, reconnect, rematch, rematchId, seatOfKey, setName, startGame, syncPlayer, type Membership } from './store';
import { $, ago, closeDialogs, copy, dialog, esc, icons, isApple, isStandalone, reason, share, toast } from './ui';
import { loadWords } from './words';

const app = $('#app')!;
const go = (hash: string, replace = false) => {
  if (replace) {
    history.replaceState(null, '', hash);
    route();
  } else location.hash = hash;
};

let screen: GameScreen | null = null;
/** Redraws the current screen when live data changes. */
let redraw = () => {};
let busy = false;

/** Runs something that needs the network, ignoring extra taps until it's finished. */
async function once(button: HTMLButtonElement | null, label: string, work: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  const before = button?.textContent ?? '';
  if (button) { button.disabled = true; button.textContent = label; }
  try {
    await work();
  } catch (e) {
    console.error(e);
    toast(`That didn’t work. Check your internet connection and try again. (${reason(e)})`, 'error');
  } finally {
    busy = false;
    if (button?.isConnected) { button.disabled = false; button.textContent = before; }
  }
}

// ---------- Screens ----------

const quilt = '<div class="quilt" aria-hidden="true"></div>';

function home(): void {
  const list = [...rooms.values()];
  if (!list.length) {
    app.innerHTML = `<main class="page">${quilt}
      <h1>Crosspatch</h1>
      <p class="lead">A word game for two. Start a game, send the link, and take turns whenever you like.</p>
      <button class="btn primary big" data-act="new">New game</button>
      <button class="btn" data-act="paste">I have a link</button>
      <button class="btn plain" data-act="help">How to play</button></main>`;
    return;
  }
  const all = list.flatMap((room) => gamesIn(room).map(([id, g]) => ({ room, id, g })))
    .sort((a, b) => (b.g.updatedAt?.toMillis() ?? 0) - (a.g.updatedAt?.toMillis() ?? 0));
  const mine = (x: (typeof all)[number]) => x.g.turn === x.room.m.seat;
  const active = all.filter((x) => x.g.status === 'active').sort((a, b) => Number(mine(b)) - Number(mine(a)));
  const done = all.filter((x) => x.g.status === 'done');
  const loading = list.some((r) => !r.view && !r.error);

  const card = ({ room, id, g }: (typeof all)[number]) => {
    const { seat } = room.m;
    const name = theirName(room);
    const finished = g.status === 'done';
    const status = finished ? resultText(g, seat, name) : g.turn === seat ? 'Your turn' : hasJoined(room) ? `${capital(name)}’s turn` : 'Waiting for them to join';
    return `<li><a class="card ${!finished && g.turn === seat ? 'mine' : ''}" href="#/g/${room.m.room}/${id}">
        <strong>${esc(capital(name))}</strong><span class="status">${esc(status)}</span>
        <span>You ${g.scores[seat]}, ${esc(hasJoined(room) ? name : 'them')} ${g.scores[seat === 0 ? 1 : 0]}</span>
        <span class="when">${ago(g.updatedAt?.toDate())}</span></a>
      ${finished ? `<button class="btn" data-act="rematch" data-room="${room.m.room}" data-game="${id}">${room.view!.games.has(rematchId(id)) ? 'Open rematch' : 'Rematch'}</button>` : ''}</li>`;
  };
  app.innerHTML = `<main class="page">${quilt}
    <h1>Crosspatch</h1>
    ${list.some((r) => r.error) ? '<p class="warn">Some games couldn’t be loaded. <button class="btn" data-act="retry">Try again</button></p>' : ''}
    <button class="btn primary big" data-act="new">New game</button>
    <h2>Current games</h2>
    ${active.length ? `<ul class="games">${active.map(card).join('')}</ul>` : `<p>${loading ? 'Loading your games…' : 'No games on the go. Start a new one.'}</p>`}
    ${done.length ? `<h2>Finished games</h2><ul class="games">${done.map(card).join('')}</ul>` : ''}
    <div class="extras">
      ${isStandalone() ? '' : '<button class="btn" data-act="install">Add to home screen</button>'}
      <button class="btn" data-act="private">My private link</button>
      <button class="btn" data-act="help">How to play</button>
    </div></main>`;
}

const nameForm = (button: string) => `<label for="name">Your name</label>
  <input id="name" name="name" maxlength="16" autocomplete="given-name" autocapitalize="words" required>
  <button class="btn primary big">${button}</button>`;

function newGameScreen(): void {
  app.innerHTML = `<main class="page"><a class="back" href="#/">${icons.back} Back</a>
    <h1>New game</h1><form data-form="create">${nameForm('Make the game')}</form>
    <p>Next you’ll get a link to send to the other player.</p></main>`;
}

function inviteScreen(room: Room, game: string): void {
  app.innerHTML = `<main class="page"><a class="back" href="#/">${icons.back} All games</a>
    <h1>Send the invite</h1>
    <p class="lead">Your game is ready. Send the link to the person you want to play. They tap it, type their name, and they’re in.</p>
    <button class="btn primary big" data-act="invite" ${inviteReady(room) ? '' : 'disabled'}>${icons.share} Send the link</button>
    <button class="btn" data-act="copy-invite" ${inviteReady(room) ? '' : 'disabled'}>Copy the link</button>
    <a class="btn" href="#/g/${room.m.room}/${game}">Take the first turn</a>
    <p>${hasJoined(room) ? `<strong>${esc(theirName(room))} has joined.</strong>` : 'The link is only for them. Anyone who has it can play as them.'}</p></main>`;
  app.dataset.room = room.m.room;
  app.dataset.game = game;
}

const gameHash = (room: string, game: string) => (game === 'home' ? '#/' : `#/g/${room}/${game}`);

/** Someone has opened a private link (an invite, or a player coming back). */
async function joinScreen(room: string, key: string, game = 'latest'): Promise<void> {
  const known = membership(room);
  if (known && known.seat !== seatOfKey(key)) {
    app.innerHTML = `<main class="page"><h1>This link is for the other player</h1>
      <p class="lead">You’re already in this game on this phone. Send this link to the person you’re playing.</p>
      <a class="btn primary big" href="${gameHash(room, game)}">Go to my game</a></main>`;
    return;
  }
  if (known) return go(gameHash(room, game), true);
  app.innerHTML = '<p class="loading">Opening your game…</p>';
  const here = location.hash;
  try {
    const { member, names } = await joinRoom(room, key);
    watchAll();
    if (location.hash !== here) return;
    if (names[member.seat]) {
      toast(`Welcome back, ${names[member.seat]}`);
      return go(gameHash(room, game), true);
    }
    askName(member, names[0], game);
  } catch (e) {
    console.error(e);
    if (location.hash !== here) return;
    linkProblem(e);
  }
}

/** Someone has opened their own private link, which has all their games. */
async function playerScreen(id: string): Promise<void> {
  app.innerHTML = '<p class="loading">Opening your games…</p>';
  const here = location.hash;
  try {
    const result = await openPlayer(id);
    if (result === 'opened') watchAll();
    if (location.hash !== here) return;
    if (result === 'opened') return go('#/', true);
    if (result === 'missing') return linkProblem({ code: 'permission-denied' });
    app.innerHTML = `<main class="page"><h1>This link is for the other player</h1>
      <p class="lead">It opens their games, not yours. Yours are all still here.</p>
      <a class="btn primary big" href="#/">Go to my games</a></main>`;
  } catch (e) {
    console.error(e);
    if (location.hash === here) linkProblem(e);
  }
}

function linkProblem(e: unknown): void {
  const wrong = (e as { code?: string }).code === 'permission-denied';
  app.innerHTML = `<main class="page"><h1>${wrong ? 'This link doesn’t work' : 'Couldn’t connect'}</h1>
      <p class="lead">${wrong ? 'Part of it may be missing. Ask for the link to be sent again, and tap it instead of typing it.' : `Check your internet connection, then try again. (${esc(reason(e))})`}</p>
      <button class="btn primary big" data-act="reload">Try again</button></main>`;
}

function askName(m: Membership, inviter: string, game: string): void {
  app.innerHTML = `<main class="page">${quilt}<h1>${esc(inviter)} wants to play</h1>
    <p class="lead">It’s Crosspatch, a word game for two. What’s your name?</p>
    <form data-form="join">${nameForm('Start playing')}</form></main>`;
  app.dataset.room = m.room;
  app.dataset.game = game;
}

function installScreen(): void {
  const how = isApple()
    ? `<ol class="steps"><li>Tap the Share button ${icons.share} in Safari. You may need to tap <strong>•••</strong> first.</li>
       <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>.</li></ol>
       <p>Do it from this page, so the app knows it’s you.</p>`
    : installPrompt
      ? '<button class="btn primary big" data-act="do-install">Add it now</button>'
      : `<ol class="steps"><li>Tap the <strong>⋮</strong> menu in Chrome.</li><li>Tap <strong>Add to Home screen</strong>, then <strong>Install</strong>.</li></ol>`;
  app.innerHTML = `<main class="page"><a class="back" href="#/">${icons.back} All games</a>
    <h1>Add to home screen</h1><p class="lead">Put Crosspatch next to your other apps, with all your games in it.</p>${how}</main>`;
}

function strangerScreen(): void {
  app.innerHTML = `<main class="page"><h1>Who’s playing?</h1>
    <p class="lead">This phone isn’t set up for that game yet. Find the first Crosspatch link you were sent and tap it, or paste your private link here.</p>
    <button class="btn primary big" data-act="paste">Paste my link</button>
    <a class="btn" href="#/">Go to the start</a></main>`;
}

// ---------- Routing ----------

function route(): void {
  closeDialogs();
  screen?.close();
  screen = null;
  redraw = () => {};
  window.scrollTo(0, 0);
  const [, page, room = '', a = '', b] = location.hash.split('/');
  switch (page) {
    case 't':
      return void joinScreen(room, a, b);
    case 'install':
      // An iPhone's home-screen app opens this address every time, starting with nothing saved.
      if (a) return void joinScreen(room, a, 'home'); // from before one link had all the games
      if (isStandalone() && playerId()) return go('#/', true);
      if (room !== playerId()) return void playerScreen(room);
      return installScreen();
    case 'me':
      return void playerScreen(room);
    case 'new':
      return newGameScreen();
    case 'invite':
    case 'g': {
      if (!membership(room)) return strangerScreen();
      if (page === 'g') screen = new GameScreen(app, room, a, go);
      redraw = () => {
        const r = rooms.get(room)!;
        if (r.error) {
          app.innerHTML = `<main class="page"><h1>Couldn’t open the game</h1><p class="lead">Check your internet connection, then try again.</p>
            <button class="btn primary big" data-act="retry">Try again</button><a class="btn" href="#/">All games</a></main>`;
        } else if (!r.view) app.innerHTML = '<p class="loading">Opening your game…</p>';
        else if (!r.view.names[r.m.seat]) {
          if (!$('[data-form=join]')) askName(r.m, theirName(r), a);
        } else if (screen) screen.update(r);
        else inviteScreen(r, a);
      };
      return redraw();
    }
    default:
      redraw = home;
      home();
  }
}

// ---------- Buttons and forms ----------

async function pasteLink(): Promise<void> {
  const text = await dialog(`<h2>Paste your link</h2><p>Paste an invite you were sent, or your own private link.</p>
    <input name="link" id="link" autocomplete="off" aria-label="Link"><button class="btn primary" id="open">Open it</button>
    <button value="" class="btn" type="button" id="cancel">Go back</button>`, (el) => {
    $('#open', el)!.addEventListener('click', (e) => { e.preventDefault(); el.close($<HTMLInputElement>('#link', el)!.value || '-'); });
    $('#cancel', el)!.addEventListener('click', () => el.close(''));
  });
  if (!text) return;
  const match = /#\/(?:t|install)\/(\w+)\/(\w+)/.exec(text);
  const all = /#\/(?:me|install)\/(\w+)/.exec(text);
  if (match) go(`#/t/${match[1]}/${match[2]}`);
  else if (all) go(`#/me/${all[1]}`);
  else toast('That doesn’t look like a Crosspatch link. Copy the whole link and try again.', 'error');
}

async function newGame(): Promise<void> {
  const list = [...rooms.values()].filter((r) => r.view);
  if (!list.length) return go('#/new');
  const choice = await dialog(`<h2>Who do you want to play?</h2>
    ${list.map((r) => `<button class="btn primary" value="${r.m.room}">${esc(capital(hasJoined(r) ? theirName(r) : 'the person I invited'))}</button>`).join('')}
    <button class="btn" value="new">Invite someone new</button><button class="btn plain" value="">Go back</button>`);
  if (choice === 'new') return go('#/new');
  const room = rooms.get(choice);
  if (room) await once(null, '', async () => go(`#/g/${choice}/${await startGame(room.m, room.m.seat)}`));
}

async function privateLinks(button: HTMLButtonElement): Promise<void> {
  await once(button, 'Getting your link…', async () => {
    const link = privateLink(await syncPlayer());
    void dialog(`<h2>My private link</h2>
      <p>This opens all your games on any phone or computer. New games show up on all of them.</p>
      <p><strong>Only send it to yourself.</strong> Anyone who has it can play as you.</p>
      <button class="btn primary" value="save">Save my link</button><button class="btn" value="">Close</button>`)
      .then((pick) => { if (pick) void share('My private Crosspatch link. Keep this safe.', link); });
  });
}

document.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLButtonElement>('[data-act]');
  if (!button) return;
  const roomOf = () => rooms.get(button.dataset.room ?? app.dataset.room ?? '')!;
  switch (button.dataset.act) {
    case 'new': return void newGame();
    case 'help': return void showHelp();
    case 'paste': return void pasteLink();
    case 'private': return void privateLinks(button);
    case 'reload': return location.reload();
    case 'retry': retryFailed(); return redraw();
    case 'install': return void once(button, 'One moment…', async () => go(`#/install/${await syncPlayer()}`));
    case 'do-install': return void installPrompt?.prompt();
    case 'invite': return void share('Let’s play Crosspatch! Tap this link to join my game.', linkForThem(roomOf(), app.dataset.game!));
    case 'copy-invite': return void copy(linkForThem(roomOf(), app.dataset.game!));
    case 'rematch': {
      const room = roomOf(), id = button.dataset.game!;
      return void once(button, 'Starting…', async () =>
        go(`#/g/${room.m.room}/${await rematch(room.m, id, room.view!.games.get(id)!.starter)}`));
    }
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (!form.dataset.form) return;
  e.preventDefault();
  const name = $<HTMLInputElement>('input', form)!.value.trim();
  if (!name) return toast('Type your name first.', 'error');
  const button = $<HTMLButtonElement>('button', form);
  if (form.dataset.form === 'create') {
    void once(button, 'Making the game…', async () => {
      const { room, game } = await createRoom(name);
      watchAll();
      go(`#/invite/${room}/${game}`, true);
    });
  } else {
    const { room, game } = app.dataset as { room: string; game: string };
    void once(button, 'Joining…', async () => {
      await setName(membership(room)!, name);
      go(gameHash(room, game), true);
    });
  }
});

// ---------- Starting up ----------

interface InstallPrompt extends Event { prompt(): Promise<void> }
let installPrompt: InstallPrompt | null = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e as InstallPrompt; });

const offline = () => document.body.classList.toggle('offline', !navigator.onLine);
window.addEventListener('online', offline);
window.addEventListener('offline', offline);

let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  const away = Date.now() - hiddenAt;
  if (away > 6 * 3600_000 && !busy && !screen?.isSending) location.reload(); // pick up any new version
  else if (away > 20_000 && !busy && !screen?.isSending) void reconnect();
});

onData(() => redraw());
window.addEventListener('hashchange', route);
offline();
watchAll();
route();
loadWords().catch(() => {}); // tried again when the first word is played

// Early versions had a service worker, which every request then went through. Phones that still
// have it drop it here, and reload so that this visit doesn't use it either.
async function dropOldWorker(): Promise<void> {
  const old = await navigator.serviceWorker?.getRegistration();
  if (old?.scope !== new URL('./', location.href).href) return;
  await old.unregister();
  await caches.delete('crosspatch-1');
  if (navigator.serviceWorker.controller) location.reload();
}
dropOldWorker().catch(() => {});
