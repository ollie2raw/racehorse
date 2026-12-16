import { describe, expect, it } from 'vitest';
import { nextSeatPresenceAction, type SeatPresenceInput } from './seatPresence';

const base: SeatPresenceInput = {
  appMode: 'multiplayer',
  joinedRoomCode: 'ABCD',
  socketId: 's1',
  socketConnected: true,
  intentionalDisconnect: false,
  mark: null,
};

describe('nextSeatPresenceAction', () => {
  it('says nothing while the player is on the multiplayer screen', () => {
    expect(nextSeatPresenceAction(base)).toEqual({ emit: null, nextMark: null });
  });

  it('says away once when the player leaves the match screen with the room still joined', () => {
    const away = nextSeatPresenceAction({ ...base, appMode: 'home' });
    expect(away).toEqual({ emit: 'away', roomCode: 'ABCD', nextMark: { roomCode: 'ABCD', socketId: 's1' } });
    // The same state again (any re-render) says nothing more: idempotent on the client too.
    expect(nextSeatPresenceAction({ ...base, appMode: 'home', mark: away.nextMark })).toEqual({ emit: null, nextMark: away.nextMark });
  });

  it('says present when the player comes back to the multiplayer screen', () => {
    const mark = { roomCode: 'ABCD', socketId: 's1' };
    expect(nextSeatPresenceAction({ ...base, mark })).toEqual({ emit: 'present', roomCode: 'ABCD', nextMark: null });
  });

  it('says away again on a new socket (a reconnect re-attaches the seat as present)', () => {
    const mark = { roomCode: 'ABCD', socketId: 'old' };
    const r = nextSeatPresenceAction({ ...base, appMode: 'home', socketId: 'new', mark });
    expect(r).toMatchObject({ emit: 'away', roomCode: 'ABCD', nextMark: { roomCode: 'ABCD', socketId: 'new' } });
  });

  it.each(['tournament'])('never says away for %s', (appMode) => {
    expect(nextSeatPresenceAction({ ...base, appMode })).toEqual({ emit: null, nextMark: null });
  });

  it('says nothing when there is no joined room, no live socket, or the player left on purpose', () => {
    for (const patch of [{ joinedRoomCode: null }, { socketConnected: false }, { socketId: null }, { intentionalDisconnect: true }] as const) {
      expect(nextSeatPresenceAction({ ...base, appMode: 'home', ...patch }).emit).toBeNull();
    }
  });

  it('forgets a stale mark when the room or socket it belonged to is gone', () => {
    const mark = { roomCode: 'ABCD', socketId: 's1' };
    expect(nextSeatPresenceAction({ ...base, appMode: 'home', joinedRoomCode: null, mark })).toEqual({ emit: null, nextMark: null });
    expect(nextSeatPresenceAction({ ...base, socketId: 'other', mark })).toEqual({ emit: null, nextMark: null });
  });
});
