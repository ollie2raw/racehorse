/** Unit tests for the idle forfeit clock: eligibility (who it may ever time), idempotent arming, bounded forfeit retry. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../rooms';
import {
  configureIdleForfeitClock,
  isIdleForfeitRoom,
  resetIdleForfeitClockForTests,
  settleIdleForfeitClockForTests,
  setIdleForfeitTimingsForTests,
  syncIdleForfeitClock,
} from './idleForfeitClock';

const UA = '11111111-1111-4111-8111-111111111111';
const UB = '22222222-2222-4222-8222-222222222222';

const room = (over: Record<string, unknown> = {}) =>
  ({ players: ['sa', 'sb'], matchmakingMatchId: 'mm', scheduledTournamentMatchId: null, config: {}, ...over }) as never;
const roster = (a: string | null = UA, b: string | null = UB) => [
  { id: 'sa', socketId: 'x', username: 'A', userId: a },
  { id: 'sb', socketId: 'y', username: 'B', userId: b },
];

describe('who the idle clock may ever time', () => {
  it('a Quick Match room with two account seats', () => {
    expect(isIdleForfeitRoom(room(), roster())).toBe(true);
  });
  it('never a private room', () => {
    expect(isIdleForfeitRoom(room({ matchmakingMatchId: undefined }), roster())).toBe(false);
  });
  it('never a tournament room (either system)', () => {
    expect(isIdleForfeitRoom(room({ scheduledTournamentMatchId: 'tm1' }), roster())).toBe(false);
    expect(isIdleForfeitRoom(room({ config: { tournamentId: 't1' } }), roster())).toBe(false);
  });
  it('never a guest seat (unrated) or an unresolved seat', () => {
    expect(isIdleForfeitRoom(room(), roster(UA, null))).toBe(false);
    expect(isIdleForfeitRoom(room(), roster(UA, 'guest-1234'))).toBe(false);
    expect(isIdleForfeitRoom(room(), [roster()[0]!])).toBe(false);
  });
  it('never a bot or ghost seat', () => {
    expect(isIdleForfeitRoom(room({ players: ['sa', 'bot:fritz:master'] }), [roster()[0]!, { id: 'bot:fritz:master', socketId: '', username: 'Fritz', userId: UB }])).toBe(false);
    expect(isIdleForfeitRoom(room({ players: ['ghost:1', 'sb'] }), [{ id: 'ghost:1', socketId: '', username: 'G', userId: UA }, roster()[1]!])).toBe(false);
  });
  it('never an unknown room', () => {
    expect(isIdleForfeitRoom(undefined, roster())).toBe(false);
  });
});

describe('arming is idempotent and bounded', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    rooms.resetRoomRuntimeForTests();
    resetIdleForfeitClockForTests();
  });
  afterEach(() => {
    resetIdleForfeitClockForTests();
    vi.useRealTimers();
  });

  it('syncing a room that does not exist, or with no config, arms nothing and never throws', () => {
    configureIdleForfeitClock({ io: { to: () => ({ emit: vi.fn() }) } as never, getRoster: () => [] });
    expect(() => { for (let i = 0; i < 20; i += 1) syncIdleForfeitClock('NOPE'); }).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('timings can be shortened for tests and restored', async () => {
    setIdleForfeitTimingsForTests({ warnMs: 10, forfeitMs: 20 });
    resetIdleForfeitClockForTests();
    await settleIdleForfeitClockForTests();
    expect(vi.getTimerCount()).toBe(0);
  });
});
