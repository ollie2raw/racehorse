// @vitest-environment jsdom
/**
 * A seated survivor of a match aborted BEFORE the first deal gets room:match_abandoned with
 * neverDealt:true. The notice is rendered by the REAL MultiplayerModeController over the REAL
 * MatchmakingScreen; the copy comes from the REAL useTournamentSessionSockets delegate.
 */
import { fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useTournamentSessionSockets } from '../match/session/tournament/useTournamentSessionSockets';

vi.mock('../components', async (orig) => ({ ...(await orig<object>()), GlobalNav: () => <nav data-testid="nav" /> }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));
const setMpSubView = vi.fn();
vi.mock('./useMultiplayerLobbyController', () => ({
  useMultiplayerLobbyActionsContext: () => ({ roomActionsUi: { setMpSubView, setRoomCode: vi.fn() } }),
}));

const { default: MultiplayerModeController } = await import('./MultiplayerModeController');

const SERVER_MESSAGE =
  'This match was cancelled before it started. Nothing was played and nothing was recorded.';
const NEVER_DEALT = {
  roomCode: 'ABCD',
  abandonedUserId: null,
  winnerId: null,
  isTournament: false,
  neverDealt: true,
  message: SERVER_MESSAGE,
};

/** Copy of buildPrivateAbandonedCopy from d54d9ed7: what a client that PREDATES neverDealt runs. */
function oldBuildPrivateAbandonedCopy(payload: {
  abandonedUsername?: string | null;
  message?: string;
  abandonedForfeitReason?: string | null;
}): { title: string; detail: string } {
  if (payload.abandonedForfeitReason === 'disconnect_timeout') {
    return { title: 'Opponent disconnected', detail: "They didn't come back in time, so you win by forfeit." };
  }
  return {
    title: 'Opponent left the game',
    detail: payload.message ?? `${payload.abandonedUsername ?? 'Your opponent'} left the game. You win by forfeit.`,
  };
}

function noticeFor(payload: object) {
  const onPrivate = vi.fn();
  const { result } = renderHook(() =>
    useTournamentSessionSockets({
      attachRuntime: {
        sessionRuntime: { sessionRef: { current: { context: { roomCode: 'abcd' } } } },
        recoveryRuntime: { clearRecoverableRoomStateRef: { current: vi.fn() }, resetMultiplayerRoomStateRef: { current: vi.fn() } },
        navigationRuntime: { appModeRef: { current: 'multiplayer' }, setAppMode: vi.fn() },
      } as never,
      authUserId: 'me',
      multiplayerIdentityUserId: 'guest',
      normalizeRoomCode: (c) => (c ?? '').toUpperCase(),
      setActionError: vi.fn(),
      tournament: { openBracket: vi.fn(), refresh: vi.fn(), registrations: [] } as never,
      sessionState: { activeTournamentId: null, setActiveTournamentId: vi.fn(), setTournamentSubView: vi.fn(), completedTournamentId: null, setCompletedTournamentId: vi.fn() } as never,
      attachRefs: { attachedTournamentMatchIdRef: { current: null } } as never,
      navigation: { finalizeTournamentMatchSession: vi.fn() } as never,
      onTournamentMatchAbandoned: vi.fn(),
      onPrivateMatchAbandoned: onPrivate,
    }),
  );
  result.current.sessionSocketDelegatesRef.current.onMatchAbandoned(payload);
  return onPrivate.mock.calls[0][0] as { context: 'multiplayer'; title: string; detail: string };
}

// Unlisted fields read as undefined, like the real (much larger) view bags would for this screen.
const bag = <T extends object>(o: T): T => new Proxy(o, { get: (t, k) => (k in t ? (t as never)[k] : undefined) });

function renderController(notice: { context: 'multiplayer'; title: string; detail: string } | null) {
  const setAppMode = vi.fn();
  const setAbandonedMatchNotice = vi.fn();
  const socket = { connected: true, emit: vi.fn() };
  const utils = render(
    <MultiplayerModeController
      mpSubView="quick"
      startGame={vi.fn()}
      connection={bag({
        connectionState: bag({ socket, isConnected: true, isConnecting: false }),
        config: bag({ serverUrl: '' }),
        connect: vi.fn(),
        setAppMode,
      }) as never}
      view={bag({
        authView: bag({ authUser: { id: 'u1' }, authProfile: { username: 'me' } }),
        matchmakingView: bag({ overlayPayload: null }),
        lobbyView: bag({}),
        liveMatchView: bag({}),
        postGameView: bag({}),
        abandonedMatchView: bag({ joinedRoom: null, players: [], abandonedMatchNotice: notice, setAbandonedMatchNotice }),
        tournamentPassthroughView: bag({}),
      }) as never}
    />,
  );
  return { ...utils, setAppMode, setAbandonedMatchNotice };
}

describe('neverDealt abort notice (rendered)', () => {
  it('new client: "Match cancelled" + the server message, no win/forfeit/rating claim', async () => {
    const notice = noticeFor(NEVER_DEALT);
    expect(notice).toEqual({ context: 'multiplayer', title: 'Match cancelled', detail: SERVER_MESSAGE });
    renderController(notice);
    const dlg = await screen.findByRole('dialog', { name: 'Match abandoned' });
    expect(within(dlg).getByRole('heading', { name: 'Match cancelled' })).toBeTruthy();
    expect(within(dlg).getByText(SERVER_MESSAGE)).toBeTruthy();
    expect(dlg.textContent).not.toMatch(/win|forfeit|rating/i);
  });

  // The screen behind the notice is a lazily loaded chunk; on a loaded CI runner the default 1 s findBy wait was not enough (flaked on #635 and on a sharded run).
  it('lands on Quick Match (Find Match one tap away) and Quick Match dismisses the notice', async () => {
    const { setAbandonedMatchNotice } = renderController(noticeFor(NEVER_DEALT));
    // The real MatchmakingScreen is what sits behind the notice, with a live Find Match entry.
    const find = await screen.findByRole('button', { name: /Find Match/ }, { timeout: 10_000 });
    expect((find as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Quick Match' }));
    expect(setMpSubView).toHaveBeenCalledWith('quick');
    expect(setAbandonedMatchNotice).toHaveBeenCalledWith(null);
  });

  it('Go Home still dismisses to home', async () => {
    const { setAppMode, setAbandonedMatchNotice } = renderController(noticeFor(NEVER_DEALT));
    fireEvent.click(await screen.findByRole('button', { name: 'Go Home' }, { timeout: 10_000 }));
    expect(setAppMode).toHaveBeenCalledWith('home');
    expect(setAbandonedMatchNotice).toHaveBeenCalledWith(null);
  });

  it('OLD client (predates neverDealt) renders the fixed old title but the server message, with no win/forfeit/rating claim', () => {
    // The old title "Opponent left the game" is fixed text inside already-shipped clients; the
    // server cannot change it. The only lever is the detail, which is the payload message.
    const old = oldBuildPrivateAbandonedCopy(NEVER_DEALT);
    expect(old.title).toBe('Opponent left the game');
    expect(old.detail).toBe(SERVER_MESSAGE);
    expect(old.detail).toMatch(/cancelled before it started/);
    expect(old.detail).not.toMatch(/win|forfeit|rating/i);
  });

  it('a real forfeit (disconnect_timeout) still says you win by forfeit', async () => {
    const notice = noticeFor({ roomCode: 'ABCD', abandonedUserId: 'opp', abandonedForfeitReason: 'disconnect_timeout' });
    renderController(notice);
    const dlg = await screen.findByRole('dialog', { name: 'Match abandoned' });
    expect(within(dlg).getByText("They didn't come back in time, so you win by forfeit.")).toBeTruthy();
  });

  it.each([false, undefined])('neverDealt=%s is unchanged (generic forfeit copy)', (neverDealt) => {
    const n = noticeFor({ roomCode: 'ABCD', abandonedUserId: 'opp', abandonedUsername: 'Sam', neverDealt });
    expect(n).toEqual({ context: 'multiplayer', title: 'Opponent left the game', detail: 'Sam left the game. You win by forfeit.' });
  });
});
