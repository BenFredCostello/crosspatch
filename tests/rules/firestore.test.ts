import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { newGame } from '../../src/engine/rules';

const K0 = '0' + 'a'.repeat(24), K1 = '1' + 'b'.repeat(24);
let env: RulesTestEnvironment;
let ben: Firestore, mum: Firestore, stranger: Firestore, nobody: Firestore;

const game = (over = {}) => ({
  ...newGame(0, Math.random), moveIds: ['', ''], createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
});
function createRoom(db: Firestore, uid: string) {
  const b = writeBatch(db);
  b.set(doc(db, 'rooms/r'), { createdBy: uid, createdAt: serverTimestamp(), name0: 'Ben', name1: '' });
  b.set(doc(db, 'rooms/r/keys/0'), { key: K0 });
  b.set(doc(db, 'rooms/r/keys/1'), { key: K1 });
  b.set(doc(db, `rooms/r/members/${uid}`), { seat: 0, key: K0 });
  b.set(doc(db, 'rooms/r/games/g'), game());
  return b.commit();
}
const next = async (db: Firestore, over = {}) => {
  const g = (await getDoc(doc(db, 'rooms/r/games/g'))).data()!;
  return { ...g, v: g.v + 1, turn: 1 - g.turn, updatedAt: serverTimestamp(), ...over };
};

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-crosspatch-rules', firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  const db = (uid: string) => env.authenticatedContext(uid).firestore() as unknown as Firestore;
  [ben, mum, stranger] = [db('ben'), db('mum'), db('stranger')];
  nobody = env.unauthenticatedContext().firestore() as unknown as Firestore;
  await assertSucceeds(createRoom(ben, 'ben'));
  await assertSucceeds(setDoc(doc(mum, 'rooms/r/members/mum'), { seat: 1, key: K1 }));
});

describe('strangers', () => {
  it('cannot read anything', async () => {
    for (const db of [stranger, nobody]) {
      for (const p of ['rooms/r', 'rooms/r/games/g', 'rooms/r/keys/0', 'rooms/r/keys/1', 'rooms/r/members/ben']) {
        await assertFails(getDoc(doc(db, p)));
      }
      await assertFails(getDocs(collection(db, 'rooms/r/games')));
      await assertFails(getDocs(collection(db, 'rooms')));
    }
  });
  it('cannot join without the right key, or write', async () => {
    const me = doc(stranger, 'rooms/r/members/stranger');
    await assertFails(setDoc(me, { seat: 1, key: '1' + 'x'.repeat(24) }));
    await assertFails(setDoc(me, { seat: 0, key: K1 }));
    await assertFails(setDoc(me, { seat: 2, key: K1 }));
    await assertFails(setDoc(doc(stranger, 'rooms/r/games/new'), game()));
    await assertFails(setDoc(doc(stranger, 'rooms/r/keys/1'), { key: K1 }));
    await assertFails(createRoom(stranger, 'stranger'));
    await assertFails(setDoc(doc(stranger, 'other/thing'), { a: 1 }));
  });
});

describe('the two players', () => {
  it('can both read the game, and list games', async () => {
    for (const db of [ben, mum]) {
      await assertSucceeds(getDoc(doc(db, 'rooms/r')));
      await assertSucceeds(getDocs(collection(db, 'rooms/r/games')));
    }
  });
  it('can rejoin from a new phone with their key', async () => {
    await assertSucceeds(setDoc(doc(stranger, 'rooms/r/members/stranger'), { seat: 0, key: K0 }));
    await assertSucceeds(getDoc(doc(stranger, 'rooms/r/games/g')));
  });
  it('the inviter can re-read the invite, but the guest cannot read the inviter’s key', async () => {
    await assertSucceeds(getDoc(doc(ben, 'rooms/r/keys/1')));
    await assertSucceeds(getDoc(doc(mum, 'rooms/r/keys/1')));
    await assertFails(getDoc(doc(mum, 'rooms/r/keys/0')));
  });
  it('can only change their own name', async () => {
    await assertSucceeds(updateDoc(doc(mum, 'rooms/r'), { name1: 'Mum' }));
    await assertFails(updateDoc(doc(mum, 'rooms/r'), { name0: 'Nope' }));
    await assertFails(updateDoc(doc(mum, 'rooms/r'), { createdBy: 'mum' }));
  });
});

describe('lists of games', () => {
  const id = 'p'.repeat(32);
  it('open with the secret id, and can’t be searched', async () => {
    await assertSucceeds(setDoc(doc(ben, 'players', id), { rooms: { r: K0 } }));
    await assertSucceeds(getDoc(doc(mum, 'players', id))); // another device that has the link
    await assertFails(getDoc(doc(nobody, 'players', id)));
    await assertFails(getDocs(collection(stranger, 'players')));
  });
  it('can grow, but never lose or change a game', async () => {
    const list = doc(ben, 'players', id);
    await assertSucceeds(setDoc(list, { rooms: { r: K0 } }));
    await assertSucceeds(setDoc(list, { rooms: { r: K0, s: K1 } }));
    await assertFails(setDoc(list, { rooms: { r: K0 } }));
    await assertFails(setDoc(list, { rooms: { r: K1, s: K1 } }));
    await assertFails(setDoc(list, { rooms: { r: K0, s: K1 }, junk: 1 }));
    await assertFails(deleteDoc(list));
    await assertFails(setDoc(doc(ben, 'players/short'), { rooms: {} }));
  });
});

describe('moves', () => {
  const path = 'rooms/r/games/g';
  it('only the player whose turn it is can move, one version at a time', async () => {
    await assertFails(setDoc(doc(mum, path), await next(mum)));
    await assertFails(setDoc(doc(ben, path), await next(ben, { v: 2 })));
    await assertFails(setDoc(doc(ben, path), await next(ben, { v: 0 })));
    const move = await next(ben);
    await assertSucceeds(setDoc(doc(ben, path), move));
    await assertFails(setDoc(doc(ben, path), move)); // the same move again
    await assertSucceeds(setDoc(doc(mum, path), await next(mum)));
  });
  it('cannot touch the other rack, add fields, delete, or change a finished game', async () => {
    const g = (await getDoc(doc(ben, path))).data()!;
    await assertFails(setDoc(doc(ben, path), await next(ben, { racks: [g.racks[0], 'AAAAAAA'] })));
    await assertFails(setDoc(doc(ben, path), await next(ben, { junk: 1 })));
    await assertFails(deleteDoc(doc(ben, path)));
    await assertSucceeds(setDoc(doc(ben, path), await next(ben, { status: 'done' })));
    await assertFails(setDoc(doc(mum, path), await next(mum)));
  });
  it('either player can start a new game', async () => {
    await assertSucceeds(setDoc(doc(mum, 'rooms/r/games/two'), game({ starter: 1, turn: 1 })));
    await assertFails(setDoc(doc(mum, 'rooms/r/games/three'), game({ v: 5 })));
  });
});
