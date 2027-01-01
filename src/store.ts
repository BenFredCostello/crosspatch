/** Everything that talks to Firebase. The rest of the app only sees these functions. */
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, disableNetwork, doc, enableNetwork, getFirestore, limit, onSnapshot, orderBy, query,
} from 'firebase/firestore';
import * as direct from 'firebase/firestore/lite';
import { applyMove, newGame, other, type GameState, type Move, type Pair, type Seat } from './engine/rules';
import { firebaseConfig } from './firebase-config';

export interface GameDoc extends GameState {
  /** Id of each player's latest move, so a repeated send is recognised and ignored. */
  moveIds: Pair<string>;
  createdAt: direct.Timestamp | null;
  updatedAt: direct.Timestamp | null;
}
export interface Membership { room: string; key: string; seat: Seat }
export interface RoomView { names: Pair<string>; games: Map<string, GameDoc> }

/** The game moved on while this move was being sent (for example, in another tab). */
export class StaleError extends Error {}

const EMULATOR = import.meta.env.VITE_EMULATOR === '1';
const app = initializeApp(EMULATOR ? { apiKey: 'demo', projectId: 'demo-crosspatch' } : firebaseConfig);
const auth = getAuth(app);
/**
 * Live updates come through `db`. Everything else uses `requests`, which sends each one separately:
 * in `db`, one save that hangs holds up every later one, so trying again would do nothing.
 */
const db = getFirestore(app);
const requests = direct.getFirestore(app);
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  direct.connectFirestoreEmulator(requests, '127.0.0.1', 8080);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Trying again won't help with these. Anything else Firebase reports is treated as a bad connection. */
const FINAL = ['permission-denied', 'not-found', 'invalid-argument'];
const canRetry = (e: unknown) => {
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' && (code.startsWith('auth/') ? code === 'auth/network-request-failed' : !FINAL.includes(code));
};
const expire = async (ms: number): Promise<never> => {
  await wait(ms);
  throw Object.assign(new Error('timed out'), { code: 'deadline-exceeded' });
};

/**
 * Runs something that needs the network, trying again for up to 30 seconds. Phones drop requests,
 * and sometimes leave one hanging, so each try gets `patience` milliseconds. Everything wrapped in
 * this is safe to repeat.
 */
function online<T>(work: () => Promise<T>, patience = 8000): Promise<T> {
  let over = false;
  const attempt = async (n: number): Promise<T> => {
    try {
      return await Promise.race([work(), expire(patience)]);
    } catch (e) {
      if (over || !canRetry(e)) throw e;
      await wait(Math.min(400 * n, 2000));
      return attempt(n + 1);
    }
  };
  return Promise.race([attempt(1), expire(30_000).finally(() => { over = true; })]);
}

/**
 * Saves as one request with a reply, so a dropped connection is noticed and tried again.
 * (Firebase's plain writes go down a long-lived stream that can stall for a minute instead.)
 */
const save = <T>(work: (tx: direct.Transaction) => T | Promise<T>): Promise<T> =>
  online(() => direct.runTransaction(requests, async (tx) => work(tx), { maxAttempts: 1 }));

async function uid(): Promise<string> {
  await auth.authStateReady();
  return (auth.currentUser ?? (await signInAnonymously(auth)).user).uid;
}

const at = (...path: string[]) => direct.doc(requests, 'rooms', ...path);

/** Each try waits as long as it needs, because two sign-ins at once could make two players. */
const signedIn = () => online(uid, 30_000);

/** Random numbers from the browser's secure source, for keys and for shuffling. */
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
function randomId(length: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from({ length }, () => chars[Math.floor(random() * chars.length)]).join('');
}

export const seatOfKey = (key: string): Seat => (key[0] === '0' ? 0 : 1);

// ---------- Remembering this device's player ----------

const STORAGE = 'crosspatch:rooms';
export function memberships(): Membership[] {
  try {
    const list: { room: string; key: string }[] = JSON.parse(localStorage.getItem(STORAGE) ?? '[]');
    return list.map(({ room, key }) => ({ room, key, seat: seatOfKey(key) }));
  } catch {
    return [];
  }
}
export const membership = (room: string) => memberships().find((m) => m.room === room);
function remember(room: string, key: string): Membership {
  const rest = memberships().filter((m) => m.room !== room).map(({ room, key }) => ({ room, key }));
  localStorage.setItem(STORAGE, JSON.stringify([{ room, key }, ...rest]));
  return { room, key, seat: seatOfKey(key) };
}

// ---------- One list of games for all of a player's devices ----------

/** The secret id of this player's list. It's the only thing in their private link. */
const PLAYER = 'crosspatch:player';
export const playerId = () => localStorage.getItem(PLAYER);

/** Adds games from the shared list to this device. Says whether any were new. */
async function addRooms(list: Record<string, string> = {}): Promise<boolean> {
  const added = await Promise.allSettled(Object.entries(list).filter(([room]) => !membership(room)).map(async ([room, key]) => {
    await claim(room, key);
    remember(room, key);
  }));
  const failed = added.find((r) => r.status === 'rejected');
  if (failed && added.every((r) => r.status === 'rejected')) throw failed.reason;
  return added.length > 0; // any that failed are tried again next time the app opens
}

/** Adds this device's games to the shared list, starting one if needed. */
export async function syncPlayer(): Promise<string> {
  const id = playerId() ?? randomId(32);
  localStorage.setItem(PLAYER, id);
  await signedIn();
  const ref = direct.doc(requests, 'players', id);
  await save(async (tx) => {
    const saved: Record<string, string> = (await tx.get(ref)).data()?.rooms ?? {};
    const missing = memberships().filter((m) => !(m.room in saved));
    if (missing.length) tx.set(ref, { rooms: { ...saved, ...Object.fromEntries(missing.map((m) => [m.room, m.key])) } });
  });
  return id;
}

/** Opens a private link, so this device shows all of that player's games as well as its own. */
export async function openPlayer(id: string): Promise<'opened' | 'missing' | 'other player'> {
  await signedIn();
  const list: Record<string, string> | undefined = (await online(() => direct.getDoc(direct.doc(requests, 'players', id)))).data()?.rooms;
  if (!list) return 'missing';
  if (memberships().some((m) => m.room in list && seatOfKey(list[m.room]) !== m.seat)) return 'other player';
  await addRooms(list);
  localStorage.setItem(PLAYER, id);
  return 'opened';
}

let watching = { id: '', stop: () => {} };
/** Tells us when a game is added to the list on another device. */
export function watchPlayer(onNew: () => void): void {
  const id = playerId();
  if (!id || id === watching.id) return;
  watching.stop();
  watching = { id, stop: () => {} };
  signedIn().then(() => {
    if (watching.id === id) watching.stop = onSnapshot(doc(db, 'players', id), (snap) => {
      addRooms(snap.data()?.rooms).then((some) => { if (some) onNew(); }, console.error);
    }, console.error);
  }, console.error);
}

// ---------- Rooms ----------

const freshGame = (starter: Seat) => ({
  ...newGame(starter, random), moveIds: ['', ''], createdAt: direct.serverTimestamp(), updatedAt: direct.serverTimestamp(),
});

export async function createRoom(name: string): Promise<{ room: string; game: string }> {
  const me = await signedIn();
  return save((tx) => {
    // New ids for each try: a room can't be created twice, even if only the reply was lost.
    const room = randomId(20), game = randomId(12);
    const keys = [`0${randomId(24)}`, `1${randomId(24)}`];
    tx.set(at(room), { createdBy: me, createdAt: direct.serverTimestamp(), name0: name, name1: '' });
    tx.set(at(room, 'keys', '0'), { key: keys[0] });
    tx.set(at(room, 'keys', '1'), { key: keys[1] });
    tx.set(at(room, 'members', me), { seat: 0, key: keys[0] });
    tx.set(at(room, 'games', game), freshGame(0));
    return { room, game, key: keys[0] };
  }).then(({ room, game, key }) => {
    remember(room, key);
    return { room, game };
  });
}

async function claim(room: string, key: string): Promise<void> {
  const ref = at(room, 'members', await signedIn());
  await save((tx) => void tx.set(ref, { seat: seatOfKey(key), key }));
}

/** Opens a private link. Fails if the key is wrong. */
export async function joinRoom(room: string, key: string): Promise<{ member: Membership; names: Pair<string> }> {
  await claim(room, key);
  const data = (await online(() => direct.getDoc(at(room)))).data()!;
  return { member: remember(room, key), names: [data.name0, data.name1] };
}

export const setName = (m: Membership, name: string) =>
  save((tx) => void tx.update(at(m.room), { [`name${m.seat}`]: name }));

/** The other player's private link key. Only the person who sent the invite can look it up. */
export async function inviteKey(room: string): Promise<string> {
  return (await online(() => direct.getDoc(at(room, 'keys', '1')))).data()!.key;
}

/** Live updates for a room and its games. */
export function watchRoom(m: Membership, onChange: (view: RoomView) => void, onError: (e: Error) => void): () => void {
  let stops: (() => void)[] = [];
  let stopped = false;
  let reclaimed = false;
  const view: Partial<RoomView> = {};
  const emit = () => view.names && view.games && onChange(view as RoomView);

  const start = () => {
    stops = [
      onSnapshot(doc(db, 'rooms', m.room), (snap) => {
        const d = snap.data();
        if (d) { view.names = [d.name0, d.name1]; emit(); }
      }, failed),
      onSnapshot(query(collection(db, 'rooms', m.room, 'games'), orderBy('updatedAt', 'desc'), limit(60)), (snap) => {
        // `updatedAt` is briefly empty while our own new game is being saved.
        view.games = new Map(snap.docs.map((d) => [d.id, d.data({ serverTimestamps: 'estimate' }) as GameDoc]));
        emit();
      }, failed),
    ];
  };
  // If the browser has given us a new anonymous sign-in, the saved key lets us back in.
  const failed = async (e: Error) => {
    if (stopped) return;
    if (reclaimed) return onError(e);
    reclaimed = true;
    stops.forEach((s) => s());
    try {
      await claim(m.room, m.key);
      if (!stopped) start();
    } catch (e2) {
      onError(e2 as Error);
    }
  };
  signedIn().then(() => { if (!stopped) start(); }, onError);
  return () => { stopped = true; stops.forEach((s) => s()); };
}

/** Phones often drop the connection while asleep. This makes a fresh one. */
export async function reconnect(): Promise<void> {
  await disableNetwork(db);
  await enableNetwork(db);
}

// ---------- Games ----------

/**
 * Saves one turn. The move runs against the latest saved game inside a transaction, so
 * sending it twice (double tap, two tabs, a lost reply) still only counts once.
 */
export async function submitMove(
  m: Membership, game: string, version: number, move: Move, isWord: (w: string) => boolean,
): Promise<void> {
  const ref = at(m.room, 'games', game);
  const moveId = `${version}:${JSON.stringify(move)}`;
  await save(async (tx) => {
    const saved = (await tx.get(ref)).data() as GameDoc;
    if (saved.moveIds[m.seat] === moveId) return; // already saved
    if (saved.v !== version) throw new StaleError();
    const { moveIds, createdAt, updatedAt: _, ...state } = saved;
    const ids: Pair<string> = [...moveIds];
    ids[m.seat] = moveId;
    tx.set(ref, { ...applyMove(state, m.seat, move, isWord, random), moveIds: ids, createdAt, updatedAt: direct.serverTimestamp() });
  });
}

/** Safe to repeat: a game that is already there is left alone. */
async function createGame(m: Membership, game: string, starter: Seat): Promise<string> {
  await signedIn();
  const ref = at(m.room, 'games', game);
  await save(async (tx) => {
    if (!(await tx.get(ref)).exists()) tx.set(ref, freshGame(starter));
  });
  return game;
}

/** Starts another game with the same person. */
export const startGame = (m: Membership, starter: Seat) => createGame(m, randomId(12), starter);

export const rematchId = (game: string) => `${game.replace(/-r\d+$/, '')}-r${Number(/-r(\d+)$/.exec(game)?.[1] ?? 0) + 1}`;

/** Both players can press Rematch at once and still land in the same new game. */
export const rematch = (m: Membership, game: string, starter: Seat) =>
  createGame(m, rematchId(game), other(starter));
