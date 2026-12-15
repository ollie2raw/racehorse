// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useTournamentSessionSockets } from './useTournamentSessionSockets';
import { buildPrivateAbandonedCopy } from './privateAbandonedCopy';

function setup(authUserId = 'me') {
  const onPrivate = vi.fn();
  const onTournament = vi.fn();
  const setAppMode = vi.fn();
  const reset = vi.fn();
  const clear = vi.fn();
  const { result } = renderHook(() =>
    useTournamentSessionSockets({
      attachRuntime: {
        sessionRuntime: { sessionRef: { current: { context: { roomCode: 'abcd' } } } },
        recoveryRuntime: { clearRecoverableRoomStateRef: { current: clear }, resetMultiplayerRoomStateRef: { current: reset } },
        navigationRuntime: { appModeRef: { current: 'multiplayer' }, setAppMode },
      } as never,
      authUserId,
      multiplayerIdentityUserId: 'guest',
      normalizeRoomCode: (c) => (c ?? '').toUpperCase(),
      setActionError: vi.fn(),
      tournament: { openBracket: vi.fn(), refresh: vi.fn(), registrations: [] } as never,
      sessionState: {
        activeTournamentId: null,
        setActiveTournamentId: vi.fn(),
        setTournamentSubView: vi.fn(),
        completedTournamentId: null,
        setCompletedTournamentId: vi.fn(),
      } as never,
      attachRefs: { attachedTournamentMatchIdRef: { current: null } } as never,
      navigation: { finalizeTournamentMatchSession: vi.fn() } as never,
      onTournamentMatchAbandoned: onTournament,
      onPrivateMatchAbandoned: onPrivate,
    }),
  );
  return { fire: (p: object) => result.current.sessionSocketDelegatesRef.current.onMatchAbandoned(p), onPrivate, setAppMode, clear, reset };
}

describe('room:match_abandoned for ordinary rooms', () => {
  it('disconnect_timeout shows the truthful copy', () => {
    const t = setup();
    t.fire({ roomCode: 'ABCD', abandonedUserId: 'opp', abandonedForfeitReason: 'disconnect_timeout', message: 'x' });
    expect(t.onPrivate).toHaveBeenCalledWith({
      context: 'multiplayer',
      title: 'Opponent disconnected',
      detail: "They didn't come back in time, so you win by forfeit.",
    });
  });
  it.each(['manual', 'missed_turns', undefined])('reason %s keeps generic copy', (reason) => {
    const t = setup();
    t.fire({ roomCode: 'ABCD', abandonedUserId: 'opp', abandonedUsername: 'Sam', abandonedForfeitReason: reason });
    expect(t.onPrivate).toHaveBeenCalledWith({
      context: 'multiplayer',
      title: 'Opponent left the game',
      detail: 'Sam left the game. You win by forfeit.',
    });
  });
  it('aborted-offer payload (roomCode + message only) clears the room, navigates and shows the message', () => {
    const t = setup();
    t.fire({ roomCode: 'ABCD', message: 'Your opponent did not arrive.' });
    expect(t.clear).toHaveBeenCalled();
    expect(t.reset).toHaveBeenCalled();
    expect(t.setAppMode).toHaveBeenCalledWith('multiplayer');
    expect(t.onPrivate).toHaveBeenCalledWith({
      context: 'multiplayer',
      title: 'Opponent left the game',
      detail: 'Your opponent did not arrive.',
    });
  });
  it('ignores own-user abandoner', () => {
    const t = setup();
    t.fire({ roomCode: 'ABCD', abandonedUserId: 'me', abandonedForfeitReason: 'disconnect_timeout' });
    expect(t.onPrivate).not.toHaveBeenCalled();
  });
  it('ignores wrong room', () => {
    const t = setup();
    t.fire({ roomCode: 'ZZZZ', abandonedUserId: 'opp' });
    expect(t.onPrivate).not.toHaveBeenCalled();
  });
  it('is idempotent on duplicate delivery', () => {
    const t = setup();
    const p = { roomCode: 'ABCD', abandonedUserId: 'opp', abandonedForfeitReason: 'disconnect_timeout' };
    t.fire(p);
    t.fire(p);
    expect(t.onPrivate).toHaveBeenCalledTimes(1);
    expect(t.setAppMode).toHaveBeenCalledTimes(1);
  });
  it('copy never claims a rating change', () => {
    const c = buildPrivateAbandonedCopy({ abandonedForfeitReason: 'disconnect_timeout' });
    expect(`${c.title} ${c.detail}`).not.toMatch(/rating|points|elo/i);
  });
});
