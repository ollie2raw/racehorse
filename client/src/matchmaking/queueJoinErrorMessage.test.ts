import { describe, expect, it } from 'vitest';
import { queueJoinErrorMessage } from './useMatchmaking';

describe('queueJoinErrorMessage', () => {
  it('shows a generic try-again for the fail-closed code', () => {
    const message = queueJoinErrorMessage('queue_unavailable');
    expect(message).toMatch(/try again/i);
    expect(message).not.toMatch(/block/i);
  });

  it.each([
    'already_queued',
    'missing_identity',
    'not_authenticated',
    'user_mismatch',
    'synthetic_forbidden',
    'internal',
    'rate_limited',
    'some_future_code',
  ])('never shows the raw code %s', (code) => {
    const message = queueJoinErrorMessage(code);
    expect(message).not.toContain(code);
    expect(message).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
    expect(message).toMatch(/try|cancel|sign in|wait|again/i);
  });

  it('tells a player with a search already open to cancel it first', () => {
    expect(queueJoinErrorMessage('already_queued')).toMatch(/cancel/i);
  });

  it('falls back to a try-again when the ack carried no code', () => {
    expect(queueJoinErrorMessage(undefined)).toMatch(/try again/i);
  });
});
