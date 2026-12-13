import { describe, expect, it } from 'vitest';
import { opponentDisconnectCopy, OPPONENT_RECONNECT_TIMEOUT_MESSAGE, OPPONENT_RECONNECT_TIMEOUT_TOAST } from './opponentDisconnectCopy';

describe('opponent disconnect copy', () => {
  it('tournament rooms: the turn clock, no reconnect deadline, no forfeit', () => {
    const copy = opponentDisconnectCopy({ graceMs: null, policy: 'turn_clock' });
    expect(copy).toBe('Opponent disconnected. The match continues on the turn clock.');
    expect(copy).not.toMatch(/\d+s|second|forfeit/i);
  });
  it('ordinary rooms keep the reconnect grace copy', () => {
    expect(opponentDisconnectCopy({ graceMs: 30_000 })).toBe('Opponent disconnected. Waiting up to 30s for them to return.');
    expect(opponentDisconnectCopy({})).toBe('Opponent disconnected. Waiting up to 30s for them to return.');
  });
});

describe('opponent disconnect copy: more states', () => {
  it('rounds grace and floors at 1s', () => {
    expect(opponentDisconnectCopy({ graceMs: 12_400 })).toBe('Opponent disconnected. Waiting up to 12s for them to return.');
    expect(opponentDisconnectCopy({ graceMs: 100 })).toBe('Opponent disconnected. Waiting up to 1s for them to return.');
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
