// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MANUAL_ATTACH_CONNECT_WAIT_MS,
  TOURNAMENT_JOIN_TRY_AGAIN_MESSAGE,
  tournamentAttachErrorCopy,
  useTournamentAttachFlow,
} from './useTournamentAttachFlow';

const { emitAttach } = vi.hoisted(() => ({ emitAttach: vi.fn() }));
vi.mock('../../../multiplayer/roomTransport', () => ({ emitTournamentAttachAssignedMatch: emitAttach }));
vi.mock('../../../tournament/tournamentAnalytics', () => ({
  setTournamentGameContext: vi.fn(),
  tournamentKindOf: vi.fn(),
  trackTournamentMatchJoined: vi.fn(),
}));
vi.mock('../../../tournament/terminalMatches', () => ({
  isTerminalTournamentMatch: () => false,
  markTerminalTournamentMatch: vi.fn(),
  readTerminalTournamentMatchIds: () => new Set<string>(),
}));
vi.mock('../../recovery/matchRecovery', () => ({ clearLastRoomCode: vi.fn() }));

function setup(opts: { connected: boolean; attached?: boolean }) {
  const socket = { connected: opts.connected, id: 's1' };
  const phases: string[] = [];
  const errors: Array<string | null> = [];
  const connect = vi.fn();
  const refs = {
    pendingTournamentAttachMatchIdRef: { current: null as string | null },
    attachedTournamentMatchIdRef: { current: opts.attached ? 'm1' : (null as string | null) },
    attachedSocketIdRef: { current: null },
    failedTournamentAttachByMatchIdRef: { current: {} },
    attachInFlightRef: { current: null as string | null },
  };
  const hook = renderHook(() =>
    useTournamentAttachFlow({
      attachRuntime: {
        socketRuntime: { socketRef: { current: socket }, connectRef: { current: connect } },
        roomRuntime: { joinedRoomResponseRef: { current: null } },
        reconnectRuntime: { preventAutoRejoinRef: { current: false } },
        recoveryRuntime: {
          applyJoinedRoomResponseRef: { current: vi.fn() },
          clearRecoverableRoomStateRef: { current: vi.fn() },
          resetMultiplayerRoomStateRef: { current: vi.fn() },
        },
        navigationRuntime: { appModeRef: { current: opts.attached ? 'multiplayer' : 'tournament' }, setAppMode: vi.fn() },
      } as never,
      multiplayerIdentityUserId: 'u1',
      showToast: vi.fn(),
      tournament: { clearRecoveryMatch: vi.fn(), clearPendingMatch: vi.fn(), endFritzLaunch: vi.fn(), recover: vi.fn() } as never,
      sessionState: {
        activeTournamentId: null,
        setActiveTournamentId: vi.fn(),
        setTournamentMatch: vi.fn(),
        consumedTournamentGameOverMatchIds: new Set(),
        markTournamentGameOverConsumed: vi.fn(),
        setTournamentAttachPhase: (p: string) => phases.push(p),
        setTournamentAttachError: (e: string | null) => errors.push(e),
      } as never,
      attachRefs: refs as never,
      navigation: { finalizeTournamentMatchSession: vi.fn() } as never,
    }),
  );
  return { ...hook, phases, errors, socket, connect };
}

describe('tournament Join recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    emitAttach.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('maps error codes to plain copy', () => {
    expect(tournamentAttachErrorCopy('match_not_ready')).not.toMatch(/_/);
    expect(tournamentAttachErrorCopy('socket_not_connected')).toBe(TOURNAMENT_JOIN_TRY_AGAIN_MESSAGE);
  });

  it('a tapped Join whose attach is skipped as already attached never stays pending', async () => {
    const { result, phases } = setup({ connected: true, attached: true });
    await act(async () => {
      await result.current.attemptTournamentAttach('m1', { manual: true });
    });
    expect(phases).toEqual(['idle']);
  });

  it('a hung ack times out into a failed state with a plain message', async () => {
    const { result, phases, errors } = setup({ connected: true });
    emitAttach.mockRejectedValue(new Error('tournament:attach_assigned_match timed out after 8000ms'));
    await act(async () => {
      await result.current.attemptTournamentAttach('m1', { manual: true });
    });
    expect(phases).toEqual(['pending', 'failed']);
    expect(errors.at(-1)).toBe('Join timed out. Try again.');
  });

  it('fails visibly when the connection never arrives, and a retry can follow', () => {
    const { result, phases, errors, connect } = setup({ connected: false });
    act(() => result.current.attachAssignedTournamentMatch('m1'));
    expect(connect).toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(MANUAL_ATTACH_CONNECT_WAIT_MS + 200); });
    expect(phases).toEqual(['pending', 'failed']);
    expect(errors.at(-1)).toBe("Couldn't reach the game server. Try again.");
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops polling on unmount', () => {
    const { result, unmount, phases } = setup({ connected: false });
    act(() => result.current.attachAssignedTournamentMatch('m1'));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(MANUAL_ATTACH_CONNECT_WAIT_MS + 200); });
    expect(phases).toEqual(['pending']);
  });
});
