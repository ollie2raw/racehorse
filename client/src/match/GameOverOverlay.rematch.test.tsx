// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameOverOverlay, type GameOverOverlayProps } from './LiveMatchScreen';
import type { GameState } from '../types';

afterEach(cleanup);

const me = { id: 'p1', username: 'me', userId: 'u1' };
const them = { id: 'p2', username: 'them', userId: 'u2' };

// Only the fields the overlay reads; the rest of GameState is irrelevant here.
const finishedGame = {
  gameOver: true,
  winnerId: 'p1',
  playerIds: ['p1', 'p2'],
  players: { p1: { score: 100 }, p2: { score: 60 } },
} as unknown as GameState;

function overlay(overrides: Partial<GameOverOverlayProps> = {}) {
  const props: GameOverOverlayProps = {
    state: finishedGame,
    myId: 'p1',
    canUseRematch: true,
    rematchRequested: false,
    rematchWaitingText: undefined,
    onRematch: vi.fn(),
    onPostGame: vi.fn(),
    players: [me, them],
    ...overrides,
  };
  render(<GameOverOverlay {...props} />);
  return props;
}

describe('multiplayer game-over modal when the opponent leaves', () => {
  it('offers Rematch and Home while both players are in the room, and Rematch sends the request', () => {
    const props = overlay();
    expect(screen.queryByText('Your opponent has left the room.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(props.onRematch).toHaveBeenCalledTimes(1);
    expect(props.onPostGame).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(props.onPostGame).toHaveBeenCalledTimes(1);
  });

  it('keeps naming the opponent after they leave (the roster no longer has them), never "Player 2"', () => {
    overlay({ players: [me], opponentName: '@them' });
    expect(screen.getAllByText('@them').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Player \d/)).toBeNull();
    cleanup();
    overlay({ players: [me] });
    expect(screen.getAllByText('Opponent').length).toBeGreaterThan(0);
  });

  it('shows the pending request while the opponent is still present', () => {
    overlay({ rematchRequested: true, rematchWaitingText: 'Waiting for opponent...' });
    expect(screen.getByRole('button', { name: 'Rematch Requested' })).toBeTruthy();
    expect(screen.getByText('Waiting for opponent...')).toBeTruthy();
  });

  it('replaces Rematch with the opponent-left message, and New Game and Home use the existing exit', () => {
    const props = overlay({ players: [me] });
    expect(screen.getByText('Your opponent has left the room.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rematch' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(props.onPostGame).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(props.onPostGame).toHaveBeenCalledTimes(2);
    expect(props.onRematch).not.toHaveBeenCalled();
  });

  it('withdraws a pending rematch when the opponent leaves after the request', () => {
    const props = overlay({
      players: [me],
      rematchRequested: true,
      rematchWaitingText: 'Waiting for opponent...',
    });
    expect(screen.queryByText('Waiting for opponent...')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rematch Requested' })).toBeNull();
    expect(screen.getByText('Your opponent has left the room.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(props.onRematch).not.toHaveBeenCalled();
    expect(props.onPostGame).toHaveBeenCalledTimes(1);
  });

  it('does not claim the opponent left while the roster is still empty', () => {
    overlay({ players: [] });
    expect(screen.queryByText('Your opponent has left the room.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Rematch' })).toBeTruthy();
  });
});

describe('multiplayer game-over modal: the series against this opponent', () => {
  const series = { wins: 2, losses: 1, games: 3 };

  it('shows the record and frames the rematch while the opponent is still in the room', () => {
    overlay({ series, opponentName: 'them' });
    expect(screen.getByRole('status', { name: 'Series against them: you 2, them 1' })).toBeTruthy();
    expect(screen.getByText('You lead 2–1. Rematch to extend it.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rematch' })).toBeTruthy();
  });

  it('is hidden once the opponent has left, since there is no next game to frame', () => {
    overlay({ series, opponentName: 'them', players: [me] });
    expect(screen.queryByText('Series')).toBeNull();
    expect(screen.getByText('Your opponent has left the room.')).toBeTruthy();
  });

  it('is hidden where rematch was never offered', () => {
    overlay({ series, opponentName: 'them', canUseRematch: false });
    expect(screen.queryByText('Series')).toBeNull();
  });

  it('is absent when no series is passed', () => {
    overlay();
    expect(screen.queryByText('Series')).toBeNull();
  });
});
