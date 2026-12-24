// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const empty = { leaderboard: [], self: null, error: null };
vi.mock('./socialApi', () => ({
  fetchGlobalLeaderboard: async () => empty,
  fetchWeeklyLeaderboard: async () => empty,
  fetchModeLeaderboard: async () => empty,
  fetchFriendsLeaderboard: async () => ({ leaderboard: [], error: null }),
}));

const { default: LeaderboardScreen } = await import('./LeaderboardScreen');
const user = { id: 'me' } as never;
afterEach(cleanup);

describe('Leaderboard cold start', () => {
  it('an empty global board says so and offers Play vs Fritz', async () => {
    const onPlay = vi.fn();
    render(<LeaderboardScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onPlay={onPlay} />);
    expect(await screen.findByText('No ranked players yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Play vs Fritz' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('an empty weekly board offers the same single call to action', async () => {
    render(<LeaderboardScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onPlay={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Weekly' }));
    expect(await screen.findByText('No ranked games this week yet.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Play vs Fritz' })).toHaveLength(1);
  });

  it('the friends tab with no friends has no Play button competing with its instruction', async () => {
    render(<LeaderboardScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onPlay={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Friends' }));
    expect(await screen.findByText('Add friends to see your friends leaderboard.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play vs Fritz' })).toBeNull();
  });
});
