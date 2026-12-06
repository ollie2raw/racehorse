import { describe, expect, it } from 'vitest';
import { resolvePostGameRematch } from './postGameRematchPolicy';

const me = { id: 'p1', username: 'me', userId: 'u1' };
const them = { id: 'p2', username: 'them', userId: 'u2' };

const base = {
  canUseRematch: true,
  rematchRequested: false,
  rematchWaitingText: undefined as string | undefined,
  players: [me, them],
  myId: 'p1',
};

describe('resolvePostGameRematch', () => {
  it('offers a rematch while both players are still in the room', () => {
    const r = resolvePostGameRematch(base);
    expect(r).toMatchObject({ useRematch: true, primaryLabel: 'Rematch', secondaryLabel: 'Home' });
    expect(r.waitingText).toBeUndefined();
  });

  it('shows the request as pending and passes the waiting text through', () => {
    const r = resolvePostGameRematch({
      ...base,
      rematchRequested: true,
      rematchWaitingText: 'Waiting for opponent...',
    });
    expect(r).toMatchObject({
      useRematch: true,
      primaryLabel: 'Rematch Requested',
      waitingText: 'Waiting for opponent...',
    });
  });

  it('withdraws the rematch and says why when the opponent has left the room', () => {
    const r = resolvePostGameRematch({ ...base, players: [me] });
    expect(r.useRematch).toBe(false);
    expect(r.primaryLabel).toBe('New Game');
    expect(r.secondaryLabel).toBe('Home');
    expect(r.waitingText).toBe('Your opponent has left the room.');
  });

  it('drops a pending request when the opponent leaves after it was sent', () => {
    const r = resolvePostGameRematch({
      ...base,
      players: [me],
      rematchRequested: true,
      rematchWaitingText: 'Waiting for opponent...',
    });
    expect(r.useRematch).toBe(false);
    expect(r.primaryLabel).toBe('New Game');
    expect(r.waitingText).toBe('Your opponent has left the room.');
  });

  it('does not claim the opponent left while the roster is unknown (empty)', () => {
    const r = resolvePostGameRematch({ ...base, players: [] });
    expect(r.useRematch).toBe(true);
    expect(r.primaryLabel).toBe('Rematch');
  });

  it('keeps the existing non-rematch labels where rematch was never available', () => {
    const r = resolvePostGameRematch({ ...base, canUseRematch: false, players: [me] });
    expect(r).toMatchObject({ useRematch: false, primaryLabel: 'New Game', secondaryLabel: 'Back' });
    expect(r.waitingText).toBeUndefined();
  });
});
