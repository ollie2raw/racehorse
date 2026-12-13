/**
 * Join-retry behaviour of the recovery machine when the SOCKET IS UP but room:join keeps being rejected
 * (stale token, rate limit) or is terminal. The host emulation mirrors useMultiplayerConnection's `connect`
 * effect handler: a `connect` effect on a live socket re-enters the machine with SOCKET_CONNECTED
 * (shouldRejoinOnConnectEffect), which is what produces the `room_join` effect.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { shouldRejoinOnConnectEffect } from './joinRecoveryTriggers';
import {
  MAX_RECOVERY_ATTEMPTS,
  createRecoveryMachine,
  isTerminalJoinError,
  recoveryBackoffMs,
  resetRecoveryConcurrencyStateForTests,
  type RecoveryEffect,
  type RecoveryMachine,
} from './recoveryMachine';

type Timer = { ms: number; cb: () => void };

function harness(opts: { socketUp?: boolean } = {}) {
  const effects: RecoveryEffect[] = [];
  const timers: Timer[] = [];
  const everScheduled: Timer[] = [];
  let socketUp = opts.socketUp ?? true;
  const ref: { m: RecoveryMachine | null } = { m: null };
  const m = createRecoveryMachine({
    scheduler: {
      schedule: (ms, cb) => {
        timers.length = 0;
        const t = { ms, cb };
        timers.push(t);
        everScheduled.push(t);
      },
      cancel: () => {
        timers.length = 0;
      },
    },
    onLog: () => {},
    onEffect: (e) => {
      effects.push(e);
      if (e.type !== 'connect') return;
      const snap = ref.m!.getSnapshot();
      if (
        shouldRejoinOnConnectEffect({
          socketConnected: socketUp,
          machineState: snap.state,
          targetRoom: snap.targetRoom,
          policyDisabled: snap.policy === 'disabled',
        })
      ) {
        ref.m!.dispatch({ type: 'SOCKET_CONNECTED' });
      }
    },
  });
  ref.m = m;
  const joins = () => effects.filter((e) => e.type === 'room_join');
  const fire = () => timers.shift()!.cb();
  return { m, effects, timers, everScheduled, joins, fire, setSocketUp: (v: boolean) => (socketUp = v) };
}

/** Enter an auto-recovery episode (socket lost in room abcd) and run the first scheduled retry => room_join. */
function startAndFirstJoin(h: ReturnType<typeof harness>) {
  h.m.dispatch({ type: 'SOCKET_LOST', roomCode: 'abcd' });
  h.fire();
}

beforeEach(() => resetRecoveryConcurrencyStateForTests());

describe('transient join rejections (stale token, room full, guest denied, rate limited)', () => {
  it.each(['Room is full (v1 supports 2 players).', 'guest_reconnect_denied', 'rate_limited'])(
    'ack %j is not terminal and schedules the next try at recoveryBackoffMs(attempt), same room',
    (error) => {
      expect(isTerminalJoinError(error)).toBe(false);
      const h = harness();
      startAndFirstJoin(h);
      expect(h.joins()).toEqual([{ type: 'room_join', roomCode: 'ABCD' }]);
      expect(h.m.getSnapshot().state).toBe('joining');

      h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error });
      const snap = h.m.getSnapshot();
      expect(snap.state).toBe('connecting');
      expect(snap.attempt).toBe(2);
      expect(snap.targetRoom).toBe('ABCD');
      expect(h.timers).toHaveLength(1);
      expect(h.timers[0].ms).toBe(recoveryBackoffMs(2));

      // The timer fires => connect on a live socket => exactly one more join for the SAME room.
      h.fire();
      expect(h.joins()).toHaveLength(2);
      expect(h.joins()[1]).toEqual({ type: 'room_join', roomCode: 'ABCD' });
    },
  );

  it('is hard-capped: MAX_RECOVERY_ATTEMPTS joins, then failed/manual_only with no timer (no storm)', () => {
    const h = harness();
    startAndFirstJoin(h);
    for (let i = 1; i < MAX_RECOVERY_ATTEMPTS; i += 1) {
      h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'rate_limited' });
      expect(h.m.getSnapshot().state).toBe('connecting');
      h.fire();
    }
    expect(h.joins()).toHaveLength(MAX_RECOVERY_ATTEMPTS);
    h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'rate_limited' });

    const snap = h.m.getSnapshot();
    expect(snap.state).toBe('failed');
    expect(snap.policy).toBe('manual_only');
    expect(snap.targetRoom).toBe('ABCD');
    expect(h.timers).toHaveLength(0);

    // Late/stale timers and stray events cannot restart it.
    for (const t of h.everScheduled) t.cb();
    h.m.dispatch({ type: 'SCHEDULED_RETRY' });
    h.m.dispatch({ type: 'SOCKET_CONNECTED' });
    h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'rate_limited' });
    expect(h.joins()).toHaveLength(MAX_RECOVERY_ATTEMPTS);
    expect(h.m.getSnapshot().state).toBe('failed');
  });
});

describe('terminal join rejections are never retried', () => {
  it.each(['match_abandoned', 'match_completed', 'Room not found.'])('ack %j', (error) => {
    expect(isTerminalJoinError(error)).toBe(true);
    const h = harness();
    startAndFirstJoin(h);
    const staleTimers = [...h.everScheduled];
    const joinsBefore = h.joins().length;

    h.m.dispatch({ type: 'ROOM_JOIN_TERMINAL', error });
    const snap = h.m.getSnapshot();
    expect(snap.state).toBe('idle');
    expect(snap.policy).toBe('disabled');
    expect(snap.targetRoom).toBeNull();
    expect(h.timers).toHaveLength(0);
    expect(h.effects.some((e) => e.type === 'clear_terminal_room')).toBe(true);

    for (const t of staleTimers) t.cb();
    h.m.dispatch({ type: 'SCHEDULED_RETRY' });
    h.m.dispatch({ type: 'USER_RETRY' }); // no target room => nothing
    h.m.dispatch({ type: 'SOCKET_CONNECTED' });
    expect(h.joins()).toHaveLength(joinsBefore);
    expect(h.m.getSnapshot().state).toBe('idle');
  });
});

describe('USER_RETRY from failed (token refresh / foreground trigger)', () => {
  function exhaust() {
    const h = harness();
    startAndFirstJoin(h);
    for (let i = 1; i < MAX_RECOVERY_ATTEMPTS; i += 1) {
      h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'x' });
      h.fire();
    }
    h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'x' });
    expect(h.m.getSnapshot().state).toBe('failed');
    return h;
  }

  it('opens a new episode (attempt 1, manualRetry) and a live socket yields exactly one room_join for the same room', () => {
    const h = exhaust();
    const before = h.m.getSnapshot();
    const joinsBefore = h.joins().length;

    h.m.dispatch({ type: 'USER_RETRY' });

    const snap = h.m.getSnapshot();
    expect(snap.episodeId).toBe(before.episodeId + 1);
    expect(snap.attempt).toBe(1);
    expect(snap.manualRetry).toBe(true);
    expect(snap.targetRoom).toBe('ABCD');
    expect(snap.state).toBe('joining');
    expect(h.joins()).toHaveLength(joinsBefore + 1);
    expect(h.joins().at(-1)).toEqual({ type: 'room_join', roomCode: 'ABCD' });
  });

  it('with the socket down it only emits connect (no join) until SOCKET_CONNECTED arrives, then joins once', () => {
    const h = exhaust();
    h.setSocketUp(false);
    const joinsBefore = h.joins().length;

    h.m.dispatch({ type: 'USER_RETRY' });
    expect(h.m.getSnapshot().state).toBe('connecting');
    expect(h.effects.at(-1)).toEqual({ type: 'connect' });
    expect(h.joins()).toHaveLength(joinsBefore);

    h.m.dispatch({ type: 'SOCKET_CONNECTED' });
    h.m.dispatch({ type: 'SOCKET_CONNECTED' }); // duplicate connect event
    expect(h.joins()).toHaveLength(joinsBefore + 1);
  });

  it('a retry started by USER_RETRY can fail again and is capped again', () => {
    const h = exhaust();
    h.m.dispatch({ type: 'USER_RETRY' });
    const joinsBefore = h.joins().length;
    for (let i = 1; i < MAX_RECOVERY_ATTEMPTS; i += 1) {
      h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'x' });
      h.fire();
    }
    h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'x' });
    expect(h.m.getSnapshot().state).toBe('failed');
    expect(h.joins().length - joinsBefore).toBe(MAX_RECOVERY_ATTEMPTS - 1);
  });
});

describe('duplicate and stale triggers', () => {
  it('a duplicate SCHEDULED_RETRY after the join started yields no second room_join', () => {
    const h = harness();
    h.m.dispatch({ type: 'SOCKET_LOST', roomCode: 'abcd' });
    const timer = h.timers[0];
    timer.cb();
    timer.cb(); // same timer delivered twice
    h.m.dispatch({ type: 'SCHEDULED_RETRY' });
    expect(h.joins()).toHaveLength(1);
  });

  it('a timer from a superseded episode emits nothing', () => {
    const h = harness();
    h.m.dispatch({ type: 'SOCKET_LOST', roomCode: 'abcd' });
    const stale = h.timers[0];
    h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT' }); // ignored: not joining
    h.m.dispatch({ type: 'USER_RETRY' }); // episode 2 joins immediately
    const joinsBefore = h.joins().length;
    stale.cb();
    expect(h.joins()).toHaveLength(joinsBefore);
  });

  it('ROOM_JOIN_OK closes the episode: idle, attempt 0, and a late timer does nothing', () => {
    const h = harness();
    startAndFirstJoin(h);
    h.m.dispatch({ type: 'ROOM_JOIN_TRANSIENT', error: 'rate_limited' });
    h.fire();
    expect(h.m.getSnapshot().attempt).toBe(2);
    const stale = [...h.everScheduled];
    h.m.dispatch({ type: 'ROOM_JOIN_OK' });
    const snap = h.m.getSnapshot();
    expect(snap.state).toBe('idle');
    expect(snap.attempt).toBe(0);
    expect(snap.manualRetry).toBe(false);
    const joinsBefore = h.joins().length;
    for (const t of stale) t.cb();
    expect(h.joins()).toHaveLength(joinsBefore);
  });
});
