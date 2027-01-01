/** Shared live data: every room this device belongs to, kept up to date. */
import { inviteKey, memberships, reconnect, syncPlayer, watchPlayer, watchRoom, type GameDoc, type Membership, type RoomView } from './store';
import { other } from './engine/rules';
import { site } from './ui';

export interface Room { m: Membership; view?: RoomView; error?: boolean; stop: () => void }
export const rooms = new Map<string, Room>();
const invites = new Map<string, string>();

let listener = () => {};
export const onData = (fn: () => void) => { listener = fn; };

/** Starts watching any rooms we aren't watching yet, and shares them with this player's other devices. */
export function watchAll(): void {
  const added: Room[] = [];
  for (const m of memberships()) {
    if (rooms.has(m.room)) continue;
    const room: Room = { m, stop: () => {} };
    rooms.set(m.room, room);
    added.push(room);
    room.stop = watchRoom(m, (view) => {
      room.view = view;
      room.error = false;
      // Fetched early because the share sheet has to open the moment it's tapped.
      if (m.seat === 0 && !invites.has(m.room)) {
        inviteKey(m.room).then((key) => { invites.set(m.room, key); listener(); }, () => {});
      }
      listener();
    }, () => { room.error = true; listener(); });
  }
  // A dropped connection can leave a new game waiting. A fresh connection gets it going.
  if (added.length) setTimeout(() => { if (added.some((r) => !r.view && !r.error)) void reconnect(); }, 8000);
  if (rooms.size) syncPlayer().catch(console.error); // tried again next time the app opens
  watchPlayer(() => { watchAll(); listener(); });
}
export function retryFailed(): void {
  for (const [id, room] of rooms) if (room.error) { room.stop(); rooms.delete(id); }
  watchAll();
}

export const theirName = (room: Room): string => room.view?.names[other(room.m.seat)] || 'your opponent';
export const hasJoined = (room: Room): boolean => !!room.view?.names[other(room.m.seat)];
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Opens all of a player's games on any device. */
export const privateLink = (id: string) => `${site()}#/me/${id}`;

/**
 * The link to send the other player. The person who sent the invite knows the other
 * player's key, so their links always let the other player in, even on a new phone.
 */
export function linkForThem(room: Room, game: string): string {
  const key = invites.get(room.m.room);
  return key ? `${site()}#/t/${room.m.room}/${key}/${game}` : `${site()}#/g/${room.m.room}/${game}`;
}
export const inviteReady = (room: Room) => invites.has(room.m.room);

export const gamesIn = (room: Room): [string, GameDoc][] => [...(room.view?.games ?? [])];
