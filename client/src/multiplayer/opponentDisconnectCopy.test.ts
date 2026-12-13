import { describe, expect, it } from 'vitest';
import { opponentDisconnectCopy, OPPONENT_RECONNECT_TIMEOUT_MESSAGE, OPPONENT_RECONNECT_TIMEOUT_TOAST } from './opponentDisconnectCopy';

describe('opponent disconnect copy', () => {
  it('tournament rooms: the turn clock, no reconnect deadline, no forfeit', () => {
    const copy = opponentDisconnectCopy({ graceMs: null, policy: 'turn_clock' });
    expect(copy).toBe('Opponent disconnected. The match continues on the turn clock.');
    expect(copy).not.toMatch(/\d+s|second|forfeit/i);
  });
  it('ordinary rooms say only that we are waiting', () => {
    expect(opponentDisconnectCopy({ graceMs: 30_000 })).toBe('Opponent disconnected. Waiting for them to return.');
    expect(opponentDisconnectCopy({})).toBe('Opponent disconnected. Waiting for them to return.');
  });
});

describe('opponent disconnect copy: more states', () => {
  it('never shows seconds or promises an action, whatever graceMs is', () => {
    for (const graceMs of [12_400, 100, 30_000, 150_000]) {
      const copy = opponentDisconnectCopy({ graceMs });
      expect(copy).toBe('Opponent disconnected. Waiting for them to return.');
      expect(copy).not.toMatch(/\d|second|forfeit/i);
    }
  });
  it('null graceMs alone is the turn clock', () => {
    expect(opponentDisconnectCopy({ graceMs: null })).toMatch(/turn clock/);
  });
  it('timeout copy is truthful: not a forfeit', () => {
    expect(OPPONENT_RECONNECT_TIMEOUT_MESSAGE).toBe("Opponent didn't return in time. Their turn was played for them.");
    expect(OPPONENT_RECONNECT_TIMEOUT_TOAST).toBe("Opponent didn't return. Their turn was played.");
    expect(`${OPPONENT_RECONNECT_TIMEOUT_MESSAGE} ${OPPONENT_RECONNECT_TIMEOUT_TOAST}`).not.toMatch(/forfeit/i);
  });
});
