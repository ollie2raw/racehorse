// @vitest-environment jsdom
/**
 * Cold start: a brand-new product has an empty feed and a one-player leaderboard. The empty feed must invite play with a
 * single call to action, and the "Top rated" rail must never show a rating change that was not measured.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../components/hub', async (importActual) => ({
  ...(await importActual<typeof import('../components/hub')>()),
  HubViewportPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../multiplayer/useFriendChallenge', () => ({
  useFriendChallenge: () => ({
    challengeFriend: vi.fn(),
    getChallengeButtonLabel: () => 'Challenge',
    isChallengeDisabled: () => false,
    getChallengeState: () => 'idle',
  }),
}));
vi.mock('../multiplayer/useFriendSocketReachability', () => ({
  useFriendSocketReachability: () => ({ isSocketReachable: () => true, hasReachabilitySnapshot: false }),
}));
vi.mock('../moderation/moderationApi', () => ({ fetchBlockedUserIds: async () => [] }));

const fetchGlobalLeaderboard = vi.fn();
vi.mock('./socialApi', async (importActual) => ({
  ...(await importActual<typeof import('./socialApi')>()),
  fetchFriendsWithPresence: async () => ({ friends: [], error: null }),
  fetchActivityFeed: async () => ({ feed: [], error: null }),
  fetchGlobalActivityFeed: async () => ({ feed: [], error: null }),
  fetchGlobalLeaderboard: () => fetchGlobalLeaderboard(),
  fetchPublicProfile: async () => ({ profile: null, error: 'none' }),
}));

const { default: ActivityFeedScreen } = await import('./ActivityFeedScreen');

const user = { id: 'me', email: 'me@example.com' } as never;
afterEach(() => {
  cleanup();
  fetchGlobalLeaderboard.mockReset();
});

function renderScreen(onNavigate = vi.fn()) {
  fetchGlobalLeaderboard.mockResolvedValue({ leaderboard: [], self: null, error: null });
  render(
    <ActivityFeedScreen
      user={user}
      onViewProfile={vi.fn()}
      onClose={vi.fn()}
      onNavigate={onNavigate}
      onNavigateToFriends={vi.fn()}
    />,
  );
  return onNavigate;
}

describe('Social feed cold start', () => {
  it('an empty feed offers one clear way to play, and states only what is true', async () => {
    const onNavigate = renderScreen();
    const empty = await screen.findByText('No activity yet');
    const block = empty.closest('.rh-sb-feed-state') as HTMLElement;
    const cta = block.querySelector('button') as HTMLButtonElement;
    expect(cta).toHaveTextContent('Play vs Fritz');
    expect(block.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(cta);
    expect(onNavigate).toHaveBeenCalledWith('botSetup');
    expect(block.textContent ?? '').not.toMatch(/online|right now|live/i);
  });

  it('Top rated shows the measured rating and no invented rating change', async () => {
    renderScreen();
    fetchGlobalLeaderboard.mockResolvedValue({
      leaderboard: [{ global_rank: 1, username: 'only_one', glicko_rating: 1234, provisional: false, ranked_games_played: 3, is_self: false }],
      self: null,
      error: null,
    });
    cleanup();
    render(<ActivityFeedScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onNavigate={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Top rated' })).toBeInTheDocument();
    expect(screen.queryByText('Trending Players')).toBeNull();
    const row = await screen.findByText('only_one');
    await waitFor(() => expect(row.closest('button')).toHaveTextContent('1,234 rating'));
    expect(row.closest('button')?.textContent ?? '').not.toMatch(/\+\d/);
  });

  it('a failed leaderboard fetch says so and never claims the board is empty', async () => {
    fetchGlobalLeaderboard.mockResolvedValueOnce({ leaderboard: [], self: null, error: 'boom' });
    render(<ActivityFeedScreen user={user} onViewProfile={vi.fn()} onClose={vi.fn()} onNavigate={vi.fn()} />);
    expect(await screen.findByText(/Couldn.t load the leaderboard/)).toBeInTheDocument();
    expect(screen.queryByText('No ranked players yet.')).toBeNull();
  });

  it('the Mentions filter does not offer Play vs Fritz (its copy is about mentions)', async () => {
    renderScreen();
    await screen.findByText('No activity yet');
    fireEvent.click(screen.getByRole('tab', { name: 'Mentions' }));
    expect(await screen.findByText(/Mentions will show up here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play vs Fritz' })).toBeNull();
  });
});
