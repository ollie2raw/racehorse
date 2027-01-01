// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedItem } from './socialApi';

const fetchActivityFeed = vi.fn();
const fetchGlobalActivityFeed = vi.fn();
const fetchBlockedUserIds = vi.fn();
vi.mock('./socialApi', async (importActual) => ({
  ...(await importActual<typeof import('./socialApi')>()),
  fetchActivityFeed: () => fetchActivityFeed(),
  fetchGlobalActivityFeed: () => fetchGlobalActivityFeed(),
}));
vi.mock('../moderation/moderationApi', () => ({ fetchBlockedUserIds: () => fetchBlockedUserIds() }));

const { default: ActivityFeedPanel } = await import('./ActivityFeedPanel');

function item(id: string, user_id: string, username: string): FeedItem {
  return {
    id,
    user_id,
    username,
    type: 'win',
    metadata: { score: 30, opponent_score: 24, mode: 'multiplayer' },
    created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  };
}

const user = { id: 'me', email: 'me@example.com' } as never;
const feed = [item('a', 'blocked-user', 'blocked_one'), item('b', 'friendly-user', 'friendly_one')];

describe('ActivityFeedPanel — blocked players', () => {
  beforeEach(() => {
    fetchActivityFeed.mockReset();
    fetchGlobalActivityFeed.mockReset();
    fetchBlockedUserIds.mockReset();
    fetchGlobalActivityFeed.mockResolvedValue({ feed, error: null });
  });

  it('hides activity by players the viewer has blocked', async () => {
    fetchBlockedUserIds.mockResolvedValue(['blocked-user']);
    render(<ActivityFeedPanel user={user} filter="all" onViewProfile={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('friendly_one')).toBeInTheDocument());
    expect(screen.queryByText('blocked_one')).toBeNull();
  });

  it('fails closed: if the block list cannot be loaded, no global activity is shown', async () => {
    fetchBlockedUserIds.mockResolvedValue(null);
    render(<ActivityFeedPanel user={user} filter="all" onViewProfile={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument());
    expect(screen.queryByText('blocked_one')).toBeNull();
    expect(screen.queryByText('friendly_one')).toBeNull();
  });

  it('signed-out viewers see the public feed without a block lookup', async () => {
    render(<ActivityFeedPanel user={null} filter="all" onViewProfile={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('blocked_one')).toBeInTheDocument());
    expect(fetchBlockedUserIds).not.toHaveBeenCalled();
  });

  it('hands the parent only the filtered list, so highlights never name a blocked player', async () => {
    fetchBlockedUserIds.mockResolvedValue(['blocked-user']);
    const onFeedChange = vi.fn();
    render(<ActivityFeedPanel user={user} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);

    await waitFor(() => expect(screen.getByText('friendly_one')).toBeInTheDocument());
    // The parent hears about it in an effect that runs just after the row is drawn.
    await waitFor(() => {
      const last = onFeedChange.mock.calls.at(-1)?.[0] as FeedItem[] | undefined;
      expect(last?.map((i) => i.username)).toEqual(['friendly_one']);
    });
    for (const call of onFeedChange.mock.calls) {
      expect((call[0] as FeedItem[]).some((i) => i.username === 'blocked_one')).toBe(false);
    }
  });

  it('hands the parent nothing when the block list cannot be loaded', async () => {
    fetchBlockedUserIds.mockResolvedValue(null);
    const onFeedChange = vi.fn();
    render(<ActivityFeedPanel user={user} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument());
    for (const call of onFeedChange.mock.calls) expect(call[0]).toEqual([]);
  });

  it('signed-out viewers still hand the parent the public list', async () => {
    const onFeedChange = vi.fn();
    render(<ActivityFeedPanel user={null} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);

    await waitFor(() => expect(onFeedChange).toHaveBeenCalledWith(feed));
  });

  it('does not reuse the previous account block list while the next account list is loading', async () => {
    fetchBlockedUserIds.mockResolvedValueOnce(['blocked-user']);
    const onFeedChange = vi.fn();
    const { rerender } = render(<ActivityFeedPanel user={user} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);
    await waitFor(() => expect(onFeedChange.mock.calls.at(-1)?.[0]).toHaveLength(1));

    fetchBlockedUserIds.mockReturnValueOnce(new Promise(() => {}));
    rerender(<ActivityFeedPanel user={{ id: 'other', email: 'o@example.com' } as never} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);
    await waitFor(() => expect(onFeedChange.mock.calls.at(-1)?.[0]).toEqual([]));
  });

  it('does not reuse the previous account block list when the next account list fails', async () => {
    fetchBlockedUserIds.mockResolvedValueOnce(['blocked-user']);
    const onFeedChange = vi.fn();
    const { rerender } = render(<ActivityFeedPanel user={user} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);
    await waitFor(() => expect(onFeedChange.mock.calls.at(-1)?.[0]).toHaveLength(1));

    fetchBlockedUserIds.mockResolvedValueOnce(null);
    rerender(<ActivityFeedPanel user={{ id: 'other', email: 'o@example.com' } as never} filter="all" onViewProfile={vi.fn()} onFeedChange={onFeedChange} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument());
    // The parent hears about it in an effect that runs just after Retry is drawn.
    await waitFor(() => expect(onFeedChange.mock.calls.at(-1)?.[0]).toEqual([]));
  });
});
