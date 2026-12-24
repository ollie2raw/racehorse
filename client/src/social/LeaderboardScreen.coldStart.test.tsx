// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const empty = { leaderboard: [], self: null, error: null };
const gate = { global: null as null | Promise<void>, weekly: null as null | Promise<void> };
vi.mock('./socialApi', () => ({
  fetchGlobalLeaderboard: async () => { await gate.global; return empty; },
  fetchWeeklyLeaderboard: async () => { await gate.weekly; return empty; },
  fetchModeLeaderboard: async () => empty,
  fetchFriendsLeaderboard: async () => ({ leaderboard: [], error: null }),
}));

const { default: LeaderboardScreen } = await import('./LeaderboardScreen');
const user = { id: 'me' } as never;
afterEach(() => { cleanup(); gate.global = null; gate.weekly = null; });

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

  it('shows loading, never the empty copy or the button, before the first fetch resolves', async () => {
    let release = () => {};
    gate.global = new Promise<void>((r) => { release = r; });
    render(<LeaderboardScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onPlay={vi.fn()} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText('No ranked players yet.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play vs Fritz' })).toBeNull();
    release();
    expect(await screen.findByText('No ranked players yet.')).toBeInTheDocument();
  });

  it('an uncached tab shows loading, not the empty copy, while its fetch is pending', async () => {
    render(<LeaderboardScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onPlay={vi.fn()} />);
    await screen.findByText('No ranked players yet.');
    let release = () => {};
    gate.weekly = new Promise<void>((r) => { release = r; });
    fireEvent.click(screen.getByRole('button', { name: 'Weekly' }));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText('No ranked games this week yet.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play vs Fritz' })).toBeNull();
    release();
    expect(await screen.findByText('No ranked games this week yet.')).toBeInTheDocument();
  });

  it('signed out, no fetch is behind the page, so it claims nothing', () => {
    render(<LeaderboardScreen user={null} onViewProfile={vi.fn()} onClose={vi.fn()} onPlay={vi.fn()} />);
    expect(screen.queryByText('No ranked players yet.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play vs Fritz' })).toBeNull();
  });
});
