import { ModeHomeButton } from '../components/nav/ModeHomeButton';
import { useEffect, useMemo, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import type { Socket } from 'socket.io-client';
import {
  HubViewportPage,
  PlayerInitialsAvatar,
  SideRailCard,
} from '../components/hub';
import SocialPageHero, { type SocialHeroStat } from './SocialPageHero';
import type { OutboundChallenge, SendFriendChallengeResult } from '../multiplayer/friendChallenge';
import { Button } from '../components/primitives/Button';
import { useFriendChallenge } from '../multiplayer/useFriendChallenge';
import { useFriendSocketReachability } from '../multiplayer/useFriendSocketReachability';
import type { AppMode } from '../types';
import {
  fetchFriendsWithPresence,
  fetchPublicProfile,
  type FeedItem,
  type FriendWithPresence,
  type PresenceStatus,
} from './socialApi';
import ActivityFeedPanel, {
  ActivityFeedFilterTabs,
  type ActivityFeedFilterTab,
} from './ActivityFeedPanel';
import { fetchGlobalLeaderboard } from './socialApi';
import './hub/hubShared.css';
import './activityFeedScreen.css';
import './socialBoard.css';
import { isTournamentsEnabled } from '../config/tournamentsFeature';
import { AvatarArt } from '../avatars/AvatarArt';

interface ActivityFeedScreenProps {
  user: User | null;
  socket?: Socket | null;
  connect?: () => void;
  sendFriendChallenge?: (target: {
    userId: string;
    username: string;
    presenceStatus: PresenceStatus;
  }) => Promise<SendFriendChallengeResult>;
  showToast?: (message: string, duration?: number) => void;
  outboundChallenge?: OutboundChallenge | null;
  clearOutboundChallenge?: () => void;
  onViewProfile: (username: string) => void;
  onClose: () => void;
  onNavigateToFriends?: () => void;
  onNavigate?: (mode: AppMode) => void;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
}

function formatMonthDay(value: string): string {
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function initials(username: string): string {
  const parts = username.replace(/[^a-zA-Z0-9]/g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return username.slice(0, 2).toUpperCase();
}

function tournamentTitle(item: FeedItem): string {
  return String(item.metadata.tournament_name ?? 'Tournament result');
}

function tournamentPlacement(item: FeedItem): string {
  return String(item.metadata.placement ?? 'Placement posted');
}

function friendsEqual(a: FriendWithPresence[], b: FriendWithPresence[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left.id !== right.id ||
      left.userId !== right.userId ||
      left.username !== right.username ||
      left.presence_status !== right.presence_status ||
      left.current_mode !== right.current_mode
    ) {
      return false;
    }
  }
  return true;
}

function ratingsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function trendingPlayersEqual(
  a: { rank: number; userId: string; username: string; rating: number }[],
  b: { rank: number; userId: string; username: string; rating: number }[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left.rank !== right.rank ||
      left.username !== right.username ||
      left.rating !== right.rating
    ) {
      return false;
    }
  }
  return true;
}

export default function ActivityFeedScreen({
  user,
  socket = null,
  connect,
  sendFriendChallenge,
  showToast,
  outboundChallenge = null,
  clearOutboundChallenge,
  onViewProfile,
  onClose,
  onNavigateToFriends,
  onNavigate,
  onOpenAuth,
  onSignOut,
}: ActivityFeedScreenProps) {
  const [feedItems, setFeedItems] = useState<FeedItem[]>([]);
  const [loadedFriends, setLoadedFriends] = useState<FriendWithPresence[]>([]);
  const [fetchedFriendRatings, setFetchedFriendRatings] = useState<Record<string, string>>({});
  const [feedFilter, setFeedFilter] = useState<ActivityFeedFilterTab>('all');
  const [trendingPlayers, setTrendingPlayers] = useState<
    { rank: number; userId: string; username: string; rating: number }[]
  >([]);
  // Pending, failed and empty are three different states; the result is keyed to the account that asked for it.
  const [trendingResult, setTrendingResult] = useState<{ uid: string; failed: boolean } | null>(null);
  const visibleFeedFilter = user ? feedFilter : 'all';

  // Keyed on the id, not the user object: Supabase hands back a fresh User on
  // every token refresh, and depending on the object refetched each time.
  const feedUserId = user?.id ?? null;
  useEffect(() => {
    if (!feedUserId) return;
    let cancelled = false;

    void fetchFriendsWithPresence().then((result) => {
      if (cancelled || result.error) return;
      setLoadedFriends((current) => (friendsEqual(current, result.friends) ? current : result.friends));
    });

    return () => {
      cancelled = true;
    };
  }, [feedUserId]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- friends = user ? loadedFriends : [] — the [] branch is a fresh literal but the memos below are cheap; hoisting is a minor refactor
  const friends = user ? loadedFriends : [];

  const friendUsernames = useMemo(
    () => new Set(friends.map((friend) => friend.username.toLowerCase())),
    [friends],
  );

  const onlineFriends = useMemo(
    () =>
      friends
        .filter((friend) => friend.presence_status === 'online' || friend.presence_status === 'in_game')
        .slice(0, 5),
    [friends],
  );

  useEffect(() => {
    if (onlineFriends.length === 0) return;
    let cancelled = false;

    void Promise.all(
      onlineFriends.map(async (friend) => {
        const result = await fetchPublicProfile(friend.username);
        return [
          friend.username,
          result.profile?.glicko_rating != null
            ? Math.round(result.profile.glicko_rating).toLocaleString()
            : '—',
        ] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      const nextRatings = Object.fromEntries(entries);
      setFetchedFriendRatings((current) => (ratingsEqual(current, nextRatings) ? current : nextRatings));
    });

    return () => {
      cancelled = true;
    };
  }, [onlineFriends]);

  const friendRatings = onlineFriends.length === 0 ? {} : fetchedFriendRatings;

  const recentTournaments = useMemo(
    () => feedItems.filter((item) => item.type === 'tournament').slice(0, 3),
    [feedItems],
  );

  const displayOnlineCount = onlineFriends.length;

  const reachabilityUserIds = useMemo(
    () => onlineFriends.map((friend) => friend.userId),
    [onlineFriends],
  );

  const { isSocketReachable, hasReachabilitySnapshot } = useFriendSocketReachability({
    socket,
    userIds: reachabilityUserIds,
    enabled: Boolean(user && socket),
  });

  useEffect(() => {
    if (!user || socket?.connected) return;
    connect?.();
  }, [connect, socket?.connected, user]);

  useEffect(() => {
    if (!feedUserId) return;
    let cancelled = false;

    void fetchGlobalLeaderboard().then((result) => {
      if (cancelled) return;
      if (result.error) {
        setTrendingResult({ uid: feedUserId, failed: true });
        return;
      }
      const nextTrendingPlayers =
        result.leaderboard.slice(0, 3).map((entry, index) => ({
          rank: index + 1,
          userId: entry.userId,
          username: entry.username,
          rating: entry.glicko_rating,
        }));
      setTrendingResult({ uid: feedUserId, failed: false });
      setTrendingPlayers((current) => (
        trendingPlayersEqual(current, nextTrendingPlayers) ? current : nextTrendingPlayers
      ));
    });

    return () => {
      cancelled = true;
    };
  }, [feedUserId]);

  const trendingState = trendingResult?.uid === feedUserId ? (trendingResult.failed ? 'failed' : 'ready') : 'pending';

  const weeklyHighlights = useMemo(() => {
    const winCounts = new Map<string, number>();
    let topScore = { username: '—', value: 0 };
    let topStreak = { username: '—', value: 0 };
    for (const item of feedItems) {
      if (item.type === 'win') {
        winCounts.set(item.username, (winCounts.get(item.username) ?? 0) + 1);
        const score = Number(item.metadata.score ?? 0);
        if (score > topScore.value) topScore = { username: item.username, value: score };
      }
      if (item.type === 'daily_fritz' && item.metadata.result === 'win') {
        winCounts.set(item.username, (winCounts.get(item.username) ?? 0) + 1);
        const score = Number(item.metadata.player_score ?? 0);
        if (score > topScore.value) topScore = { username: item.username, value: score };
      }
      if (item.type === 'streak') {
        const streak = Number(item.metadata.streak ?? 0);
        if (streak > topStreak.value) topStreak = { username: item.username, value: streak };
      }
    }
    const mostWins = [...winCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      mostWins: mostWins ? { username: mostWins[0], value: mostWins[1] } : null,
      topScore: topScore.value ? topScore : null,
      topStreak: topStreak.value ? topStreak : null,
    };
  }, [feedItems]);

  const suggestedRivals = useMemo(() => {
    const onlineIds = new Set(onlineFriends.map((f) => f.userId));
    return friends
      .filter((friend) => !onlineIds.has(friend.userId))
      .slice(0, 3);
  }, [friends, onlineFriends]);

  const socialHeroStats = useMemo<SocialHeroStat[]>(
    () => [
      {
        label: 'Online',
        value: String(displayOnlineCount),
        qualifier: displayOnlineCount > 0 ? 'live now' : 'quiet',
      },
      {
        label: 'Rivals',
        value: String(friends.length),
        qualifier: friends.length > 0 ? 'in your circle' : 'none yet',
      },
      {
        label: 'Activity',
        value: String(feedItems.length),
        qualifier: 'recent posts',
      },
      {
        label: 'Top streak',
        value: weeklyHighlights.topStreak?.value != null ? String(weeklyHighlights.topStreak.value) : '—',
        qualifier: weeklyHighlights.topStreak?.username ?? undefined,
        accent: true,
      },
    ],
    [displayOnlineCount, feedItems.length, friends.length, weeklyHighlights.topStreak],
  );


  const noopToast = useMemo(() => (_message: string) => undefined, []);
  const {
    challengeFriend,
    getChallengeButtonLabel,
    isChallengeDisabled,
    getChallengeState,
  } = useFriendChallenge({
    socket,
    connect,
    sendFriendChallenge:
      sendFriendChallenge
      ?? (async () => ({ ok: false, error: 'not_connected' as const })),
    showToast: showToast ?? noopToast,
    outboundChallenge,
    clearOutboundChallenge: clearOutboundChallenge ?? (() => undefined),
    isSocketReachable,
    hasReachabilitySnapshot,
  });

  const renderChallengeButton = (
    friend: { userId: string; username: string; presenceStatus: PresenceStatus },
  ) => {
    const state = getChallengeState(friend.userId);
    const disabled = !sendFriendChallenge || isChallengeDisabled(friend.userId, friend.presenceStatus);
    const label = getChallengeButtonLabel(friend.userId, friend.presenceStatus);
    const unreachable = label === 'Unavailable';
    return (
      <button
        className={`rh-sf-challenge-btn rh-sf-challenge-btn--gold${state === 'pending' ? ' is-pending' : ''}`}
        type="button"
        disabled={disabled}
        title={
          unreachable
            ? 'Friend is not reachable for a realtime challenge right now.'
            : undefined
        }
        onClick={() => {
          void challengeFriend(friend);
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <HubViewportPage
      currentMode="feed"
      className="rh-sf-page rh-sf-screen rh-sb-page"
      onNavigate={(mode) => {
        if (mode === 'home') {
          onClose();
          return;
        }
        onNavigate?.(mode);
      }}
      onOpenAuth={onOpenAuth}
      onSignOut={onSignOut}
    >
      <div className="rh-hub-inner rh-sf-page-inner social-page-inner">
        <div className="rh-hub-grid rh-sf-layout-grid social-layout-grid">
          <main className="rh-hub-main rh-sf-main-column social-main-column">
            <ModeHomeButton onHome={onClose} />
            <SocialPageHero
              eyebrow="Community"
              title="Social"
              tagline="Recent results from players across Racehorse, in the order they happened."
              actions={(
                <>
                  <button type="button" className="rh-sb-btn" onClick={onClose}>
                    <span aria-hidden="true">←</span> Home
                  </button>
                  {!user && onOpenAuth ? (
                    <button type="button" className="rh-sb-btn rh-sb-btn--accent" onClick={onOpenAuth}>
                      Join Racehorse
                    </button>
                  ) : onNavigateToFriends ? (
                    <button type="button" className="rh-sb-btn rh-sb-btn--accent" onClick={onNavigateToFriends}>
                      Find Players
                    </button>
                  ) : null}
                </>
              )}
              stats={user ? socialHeroStats : undefined}
              filters={(
                <ActivityFeedFilterTabs
                  filter={visibleFeedFilter}
                  onFilterChange={setFeedFilter}
                  signedIn={Boolean(user)}
                />
              )}
            />

                <ActivityFeedPanel
                  user={user}
                  filter={visibleFeedFilter}
                  friendUsernames={friendUsernames}
                  selfUserId={user?.id}
                  onViewProfile={onViewProfile}
                  onOpenAuth={onOpenAuth}
                  onFeedChange={setFeedItems}
                  emptyAction={
                    onNavigate && visibleFeedFilter !== 'mentions' ? (
                      <Button variant="tier-elite" onClick={() => onNavigate('botSetup')}>
                        Play vs Fritz
                      </Button>
                    ) : undefined
                  }
                  />
              </main>

              <aside className="rh-hub-rail rh-sf-sidebar rh-sf-right-rail social-right-rail" aria-label="Social sidebar">
              <section className="rh-hub-panel rh-hub-rail-card rh-sf-widget rh-social-card rh-sf-widget--friends social-right-card online-friends">
                <div className="rh-sf-widget-head">
                  <h2 className="rh-sf-widget-title">Online Now</h2>
                  <span className={`rh-sf-widget-online${displayOnlineCount === 0 ? ' is-muted' : ''}`}>
                    {displayOnlineCount > 0 ? `${displayOnlineCount} online` : 'None online'}
                  </span>
                </div>
                <div className="rh-sf-online-strip">
                  {onlineFriends.length > 0 ? onlineFriends.map((friend) => {
                    const inGame = friend.presence_status === 'in_game';
                    return (
                      <button
                        key={friend.id}
                        type="button"
                        className="rh-sf-online-chip"
                        onClick={() => onViewProfile(friend.username)}
                        title={friend.username}
                      >
                        <span className="rh-sf-avatar-wrap">
                          <span className="rh-sf-avatar rh-social-avatar rh-sf-avatar--online-strip">
                            <AvatarArt userId={friend.userId}>{initials(friend.username)}</AvatarArt>
                          </span>
                          <span
                            className={`rh-sf-avatar-dot${inGame ? ' is-ingame' : ''}`}
                            aria-hidden="true"
                          />
                        </span>
                        <span className="rh-sf-online-chip-name">{friend.username}</span>
                        {inGame ? (
                          <span className="rh-sf-online-chip-status is-ingame">In game</span>
                        ) : null}
                      </button>
                    );
                  }) : (
                    <p className="rh-sf-widget-empty">{user ? 'No friends online right now.' : 'Sign in to see who is online.'}</p>
                  )}
                </div>
                {user && onNavigateToFriends ? (
                  <button className="rh-sf-widget-link" type="button" onClick={onNavigateToFriends}>
                    View All Friends
                    <span aria-hidden="true">›</span>
                  </button>
                ) : null}
              </section>

              <SideRailCard
                title="Top rated"
                action={(
                  <button
                    type="button"
                    className="rh-hub-rail-link"
                    onClick={() => user ? onNavigate?.('leaderboard') : onOpenAuth?.()}
                  >
                    {user ? 'View Leaderboard' : 'Sign In'}
                  </button>
                )}
              >
                <div className="rh-sf-ranked-list">
                  {!user ? (
                    <p className="rh-sf-widget-empty">Sign in to explore the leaderboard.</p>
                  ) : trendingState === 'failed' ? (
                    <p className="rh-sf-widget-empty">Couldn&apos;t load the leaderboard.</p>
                  ) : trendingState === 'pending' ? null : trendingPlayers.length === 0 ? (
                    <p className="rh-sf-widget-empty">No ranked players yet.</p>
                  ) : trendingPlayers.map((player) => (
                    <button
                      key={player.username}
                      type="button"
                      className="rh-sf-ranked-row"
                      onClick={() => onViewProfile(player.username)}
                    >
                      <span className={`rh-sf-ranked-num rank-${player.rank}`}>#{player.rank}</span>
                      <span className={`rh-sf-ranked-crown rank-${player.rank}`} aria-hidden>♛</span>
                      <PlayerInitialsAvatar username={player.username} userId={player.userId} size="sm" />
                      <span className="rh-sf-ranked-copy">
                        <strong>{player.username}</strong>
                        <span>{Math.round(player.rating).toLocaleString()} rating</span>
                      </span>
                    </button>
                  ))}
                </div>
              </SideRailCard>

              <SideRailCard
                title="Recent Highlights"
              >
                <div className="rh-sf-highlights-grid">
                  <article>
                    <span aria-hidden>🏆</span>
                    <strong>{weeklyHighlights.mostWins?.value ?? '—'}</strong>
                    <p>Most Wins</p>
                    <small>{weeklyHighlights.mostWins?.username ?? '—'}</small>
                  </article>
                  <article>
                    <span aria-hidden>◎</span>
                    <strong>{weeklyHighlights.topScore?.value ?? '—'}</strong>
                    <p>Top Score</p>
                    <small>{weeklyHighlights.topScore?.username ?? '—'}</small>
                  </article>
                  <article>
                    <span aria-hidden>🔥</span>
                    <strong>{weeklyHighlights.topStreak?.value ?? '—'}</strong>
                    <p>Longest Streak</p>
                    <small>{weeklyHighlights.topStreak?.username ?? '—'}</small>
                  </article>
                </div>
              </SideRailCard>


              {isTournamentsEnabled() ? (
              <section className="rh-sf-widget rh-social-card rh-sf-widget--tournaments social-right-card recent-tournaments">
                <h2 className="rh-sf-widget-title rh-sf-widget-title--solo">Recent Tournament Winners</h2>
                <div className="rh-sf-widget-list">
                  {recentTournaments.length > 0 ? recentTournaments.map((item) => (
                    <div className="rh-sf-tournament" key={item.id}>
                      <span className="rh-sf-trend-icon rh-sf-trend-icon--trophy" aria-hidden="true">🏆</span>
                      <span className="rh-sf-trend-copy">
                        <strong>{tournamentTitle(item)}</strong>
                        <span className="rh-sf-trend-detail rh-sf-trend-detail--tournament">{tournamentPlacement(item)}</span>
                      </span>
                      <span className="rh-sf-tournament-date">{formatMonthDay(item.created_at)}</span>
                      <span className="rh-sf-row-chevron" aria-hidden="true">›</span>
                    </div>
                  )) : (
                    <div className="rh-sf-widget-empty rh-sf-widget-empty--rich">
                      <span className="rh-sf-widget-empty-icon" aria-hidden="true">🏆</span>
                      <p>Tournament placements show up here when your community posts results.</p>
                    </div>
                  )}
                </div>
                <button
                  className="rh-sf-widget-link"
                  type="button"
                  onClick={() => onNavigate?.('tournament')}
                >
                  View Tournaments
                  <span aria-hidden="true">›</span>
                </button>
              </section>
              ) : null}

              <section className="rh-hub-panel rh-hub-rail-card rh-sf-widget suggested-rivals">
                <h2 className="rh-hub-rail-title">Suggested Rivals</h2>
                <div className="rh-sf-rivals-list">
                  {suggestedRivals.length > 0 ? suggestedRivals.map((rival) => (
                    <div key={rival.id} className="rh-sf-rival-card">
                      <button type="button" className="rh-sf-rival-profile" onClick={() => onViewProfile(rival.username)}>
                        <PlayerInitialsAvatar username={rival.username} userId={rival.userId} size="sm" />
                        <span>
                          <strong>{rival.username}</strong>
                          <span>Rating {friendRatings[rival.username] ?? '—'}</span>
                        </span>
                      </button>
                      {renderChallengeButton({
                        userId: rival.userId,
                        username: rival.username,
                        presenceStatus: rival.presence_status,
                      })}
                    </div>
                  )) : (
                    <p className="rh-sf-widget-empty">
                      {user ? 'Add friends to get rival suggestions.' : 'Sign in to find rivals.'}
                    </p>
                  )}
                </div>
              </section>
        </aside>
      </div>
    </div>
    </HubViewportPage>
  );
}
