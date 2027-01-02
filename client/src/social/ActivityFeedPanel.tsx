import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { useAsyncData } from '../hooks/useAsyncData';
import { fetchActivityFeed, fetchGlobalActivityFeed, type FeedItem } from './socialApi';
import { fetchBlockedUserIds } from '../moderation/moderationApi';
import { withoutBlockedPlayers } from '../moderation/blockedFeed';
import {
  buildFeedRowViewModel,
  type FeedRowViewModel,
} from './activityFeedRowModel';
import './activityFeed.css';
import './socialBoard.css';
import { AvatarArt } from '../avatars/AvatarArt';

export type ActivityFeedFilterTab = 'all' | 'friends' | 'wins' | 'streaks' | 'tournaments' | 'mentions';

const FILTER_TABS: { id: ActivityFeedFilterTab; label: string }[] = [
  { id: 'all', label: 'All Activity' },
  { id: 'friends', label: 'Friends' },
  { id: 'wins', label: 'Wins' },
  { id: 'streaks', label: 'Streaks' },
  { id: 'tournaments', label: 'Tournaments' },
  { id: 'mentions', label: 'Mentions' },
];

function initials(username: string): string {
  const parts = username.replace(/[^a-zA-Z0-9]/g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return username.slice(0, 2).toUpperCase();
}

function avatarHue(username: string): number {
  let hash = 0;
  for (let i = 0; i < username.length; i += 1) {
    hash = username.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 360;
}


type BoardOutcome = 'win' | 'loss' | 'neutral';

const BOARD_MODE_LABEL: Record<FeedItem['type'], string> = {
  win: 'Match',
  loss: 'Match',
  streak: 'Streak',
  tournament: 'Tournament',
  puzzle: 'Puzzle Rush',
  daily_fritz: 'Daily Fritz',
};

/** Everything the board's five-column row needs, derived from the shared
 *  view model plus the raw item — outcome tone, a signed margin, a plain
 *  mode label. No new data fetch; same metadata the feed already carries. */
function boardRow(item: FeedItem, vm: FeedRowViewModel): {
  modeLabel: string;
  outcome: BoardOutcome;
  margin: string | undefined;
  badge: { label: string; kind: 'skunk' | 'win' | 'loss' | 'neutral' } | undefined;
} {
  const meta = item.metadata;
  const won =
    item.type === 'win' ||
    meta.won === true ||
    meta.result === 'win' ||
    (item.type === 'tournament' && String(meta.placement ?? '').toLowerCase().includes('1st'));
  const lost = item.type === 'loss' || meta.won === false || meta.result === 'loss';
  const outcome: BoardOutcome = won ? 'win' : lost ? 'loss' : 'neutral';

  let margin: string | undefined;
  const a = Number(meta.score ?? meta.player_score);
  const b = Number(meta.opponent_score ?? meta.fritz_score);
  if (Number.isFinite(a) && Number.isFinite(b)) {
    const diff = a - b;
    margin = `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff)}`;
  } else if (vm.ratingDelta) {
    margin = vm.ratingDelta;
  } else if (vm.pointsLine) {
    margin = vm.pointsLine;
  }

  let badge: { label: string; kind: 'skunk' | 'win' | 'loss' | 'neutral' } | undefined;
  const src = vm.badge ?? vm.modeBadge;
  if (src) {
    const kind =
      src.tone === 'skunk' || (src.tone === 'gold' && /skunk/i.test(src.label))
        ? 'skunk'
        : outcome === 'win'
          ? 'win'
          : outcome === 'loss'
            ? 'loss'
            : 'neutral';
    badge = { label: src.label, kind };
  }

  return {
    modeLabel: vm.modeBadge?.label ?? BOARD_MODE_LABEL[item.type],
    outcome,
    margin,
    badge,
  };
}

interface ActivityFeedFilterTabsProps {
  filter: ActivityFeedFilterTab;
  onFilterChange: (filter: ActivityFeedFilterTab) => void;
  signedIn: boolean;
}

export function ActivityFeedFilterTabs({ filter, onFilterChange, signedIn }: ActivityFeedFilterTabsProps) {
  return (
    <nav className="rh-sb-filters" role="tablist" aria-label="Activity filters">
      {FILTER_TABS.filter((tab) => signedIn || (tab.id !== 'friends' && tab.id !== 'mentions')).map((tab) => (
        <button
          key={tab.id}
          data-filter={tab.id}
          type="button"
          role="tab"
          aria-selected={filter === tab.id}
          className="rh-sb-filter"
          onClick={() => onFilterChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

interface ActivityFeedPanelProps {
  user: User | null;
  filter: ActivityFeedFilterTab;
  friendUsernames?: Set<string>;
  /** Supabase id of the signed-in player — the row whose `user_id`
   *  matches gets the gold left bar. */
  selfUserId?: string;
  onViewProfile: (username: string) => void;
  onOpenAuth?: () => void;
  emptyAction?: React.ReactNode;
  onFeedChange?: (feed: FeedItem[]) => void;
}

/** The heading a result sits under: Today, Yesterday, or the date. */
function dayLabel(isoDate: string): string {
  const midnight = (date: Date) => new Date(date).setHours(0, 0, 0, 0);
  const date = new Date(isoDate);
  const days = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
  if (days < 1) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

function timeAgo(isoDate: string): string {
  const ms = Date.now() - new Date(isoDate).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function filterItems(
  items: FeedItem[],
  filter: ActivityFeedFilterTab,
  friendUsernames: Set<string>,
): FeedItem[] {
  switch (filter) {
    case 'wins':
      return items.filter((item) => item.type === 'win');
    case 'streaks':
      return items.filter((item) => item.type === 'streak');
    case 'tournaments':
      return items.filter((item) => item.type === 'tournament');
    case 'friends':
      return items.filter((item) => friendUsernames.has(item.username.toLowerCase()));
    case 'mentions':
      return [];
    default:
      return items;
  }
}

export default function ActivityFeedPanel({
  user,
  filter,
  friendUsernames = new Set(),
  selfUserId,
  onViewProfile,
  onOpenAuth,
  emptyAction,
  onFeedChange,
}: ActivityFeedPanelProps) {
  const [visibleCount, setVisibleCount] = useState(10);

  const { data: globalData, loading: globalLoading, error: globalError, refetch: refetchGlobal } = useAsyncData<FeedItem[]>(
    async () => {
      const result = await fetchGlobalActivityFeed();
      if (result.error) throw new Error(result.error);
      return result.feed;
    },
    [],
    { errorMessage: 'The activity feed could not be loaded.' },
  );
  const isFriendsFilter = filter === 'friends' && Boolean(user);
  const { data: friendsData, loading: friendsLoading, error: friendsError, refetch: refetchFriends } = useAsyncData<FeedItem[]>(
    async () => {
      const result = await fetchActivityFeed();
      if (result.error) throw new Error(result.error);
      return result.feed;
    },
    [user?.id],
    { enabled: isFriendsFilter, errorMessage: 'Your friends\' activity could not be loaded.' },
  );
  // Players the viewer has blocked are left out of the feed. The global feed is
  // a shared public cache, so this is applied here rather than on the server.
  // Fail closed: for a signed-in viewer the global feed waits for the block
  // list, and shows the normal error/retry state if it can't be loaded, rather
  // than showing unfiltered activity. The friends feed needs no wait: blocking
  // removes the friendship, so a blocked player is never in it.
  const {
    data: blockedUserIds,
    loading: blocksLoading,
    error: blocksError,
    refetch: refetchBlocks,
  } = useAsyncData<string[]>(
    async () => {
      const ids = await fetchBlockedUserIds();
      if (ids === null) throw new Error('Activity is unavailable right now.');
      return ids;
    },
    [user?.id],
    { enabled: Boolean(user) },
  );
  const needsBlockList = Boolean(user) && !isFriendsFilter;
  const data = isFriendsFilter ? friendsData : needsBlockList && !blockedUserIds ? undefined : globalData;
  const loading = isFriendsFilter ? friendsLoading : globalLoading || (needsBlockList && blocksLoading);
  const error = isFriendsFilter ? friendsError : globalError ?? (needsBlockList ? blocksError : null);
  const refetch = isFriendsFilter
    ? refetchFriends
    : () => {
        refetchGlobal();
        if (needsBlockList) refetchBlocks();
      };

  const feed = useMemo(
    () => withoutBlockedPlayers(data ?? [], blockedUserIds),
    [data, blockedUserIds],
  );

  // `onFeedChange` is a plain prop callback — keep it out of the bridge effect's
  // deps so a parent passing an inline function doesn't re-fire it every render.
  const onFeedChangeRef = useRef(onFeedChange);
  useEffect(() => {
    onFeedChangeRef.current = onFeedChange;
  });

  const signedIn = Boolean(user);
  // Bridge the feed up to the parent (Recent Highlights etc.) + reset pagination
  // on a fresh load. The parent gets the same block-filtered list the viewer
  // sees, and for a signed-in viewer nothing until the block list is known.
  useEffect(() => {
    if (globalError) {
      onFeedChangeRef.current?.([]);
      return;
    }
    if (globalData) {
      onFeedChangeRef.current?.(
        signedIn
          ? blockedUserIds && !blocksLoading && !blocksError
            ? withoutBlockedPlayers(globalData, blockedUserIds)
            : []
          : globalData,
      );
    }
  }, [globalData, globalError, blockedUserIds, blocksLoading, blocksError, signedIn]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate pagination reset when a new feed lands (matches the pre-hook load())
    if (globalData) setVisibleCount(10);
  }, [globalData]);

  const filtered = useMemo(
    () => filterItems(feed, filter, friendUsernames),
    [feed, filter, friendUsernames],
  );
  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const canLoadMore = visibleCount < filtered.length;

  if (loading) {
    return (
      <section className="rh-sb-table" aria-label="Activity feed">
        <div className="rh-sb-feed-state" aria-live="polite">
          <span className="rh-sb-feed-state__kicker">Loading</span>
          <strong>Building the community feed…</strong>
          <p>Recent wins, streaks, and tournament results will appear here.</p>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="rh-sb-table" aria-label="Activity feed">
        <div className="rh-sb-feed-state" role="alert">
          <span className="rh-sb-feed-state__kicker">Feed unavailable</span>
          <strong>{error}</strong>
          <p>
            <button type="button" className="rh-sb-btn" onClick={() => void refetch()}>Retry</button>
          </p>
        </div>
      </section>
    );
  }

  if (filtered.length === 0) {
    return (
      <section className="rh-sb-table" aria-label="Activity feed">
        <div className="rh-sb-feed-state">
          <span className="rh-sb-feed-state__kicker">No activity yet</span>
          <strong>
            {filter === 'mentions'
              ? 'Mentions will show up here when rivals tag you.'
              : 'Community results will appear here as players finish games.'}
          </strong>
          <p>
            {filter === 'mentions'
              ? 'Follow active players to turn this into a real conversation.'
              : 'Wins, streaks and Daily Fritz runs will land here first.'}
          </p>
          {emptyAction}
        </div>
      </section>
    );
  }

  return (
    <section className="rh-sb-table" aria-label="Activity feed">
      {visibleItems.map((item, index) => {
        const day = dayLabel(item.created_at);
        const newDay = index === 0 || day !== dayLabel(visibleItems[index - 1].created_at);
        const vm = buildFeedRowViewModel(item);
        const row = boardRow(item, vm);
        const isSelf = selfUserId != null && item.user_id === selfUserId;
        const outcomeClass =
          row.outcome === 'win' ? ' is-win' : row.outcome === 'loss' ? ' is-loss' : '';
        return (
          <Fragment key={item.id}>
          {newDay ? <h3 className="rh-sb-day">{day}</h3> : null}
          <button
            type="button"
            className={`rh-sb-row rh-sb-row-grid${isSelf ? ' rh-sb-row--self' : ''}`}
            onClick={() => {
              if (user) onViewProfile(item.username);
              else onOpenAuth?.();
            }}
            title={user ? `View ${item.username}'s profile` : 'Sign in to view profiles'}
          >
            <span className="rh-sb-who">
              <span
                className="rh-sb-avatar"
                aria-hidden="true"
                style={{ '--rh-sb-avatar-hue': String(avatarHue(item.username)) } as React.CSSProperties}
              >
                <AvatarArt userId={item.user_id}>{initials(item.username)}</AvatarArt>
              </span>
              <span className="rh-sb-who__copy">
                <span className="rh-sb-who__name">
                  <span className="rh-sb-who__handle">{item.username}</span>
                  {isSelf ? <span className="rh-sb-you">You</span> : null}
                </span>
              </span>
            </span>

            <span className="rh-sb-what">
              {vm.action}
              {row.badge?.kind === 'skunk' || vm.badge?.label === 'Forfeit' || item.type === 'tournament' ? row.badge && (
                <span className={`rh-sb-badge rh-sb-badge--${row.badge.kind}`}>{row.badge.label}</span>
              ) : null}
              {vm.secondary && vm.secondary !== row.modeLabel ? (
                <span className="rh-sb-what__sub">
                  {vm.secondary}
                </span>
              ) : null}
            </span>

            <span className="rh-sb-score">
              {vm.scoreLine ? (
                <span className="rh-sb-score__line">{vm.scoreLine.replace(/\s*[-–]\s*/, '–')}</span>
              ) : null}
              {row.margin ? (
                <span
                  className={`rh-sb-score__margin${
                    row.badge?.kind === 'skunk' ? ' is-accent' : outcomeClass
                  }`}
                >
                  {row.margin}
                </span>
              ) : null}
            </span>

            <span>
              <span className="rh-sb-mode">{row.modeLabel}</span>
            </span>

            <span className="rh-sb-when">
              <time dateTime={item.created_at}>{timeAgo(item.created_at).replace(' ago', '')}</time>
            </span>
          </button>
          </Fragment>
        );
      })}

      {canLoadMore ? (
        <div className="rh-sb-tfoot">
          <button
            type="button"
            className="rh-sb-btn"
            onClick={() => setVisibleCount((count) => count + 10)}
          >
            Load earlier activity
          </button>
        </div>
      ) : null}
    </section>
  );
}
