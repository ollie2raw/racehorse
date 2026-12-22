import React, { Fragment, useContext, useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { formatRating } from '../ranking/displayRating';
import { hidesReviewSurfaces } from '../config/reviewSurface';
import { BrandLogo } from './BrandLogo';
import { Button } from './primitives';
import { APP_PRIMARY_TABS, APP_PRIMARY_TAB_COLORS } from './nav/appPrimaryTabs';
import { useAuth } from '../auth/useAuth';
import { isGuestUser } from '../auth/guestSession';
import { fetchFriends } from '../friends/friendsApi';
import type { AppMode } from '../types';
import type { PrimaryArea } from '../presentation/surfacePresentation';
import { RouteChromeOwnedContext } from '../presentation/routeChromeContext';
import './globalNavAccountMenu.css';

/**
 * The app presentation owner mounts one live GlobalNav across route transitions.
 * Keep last-known HUD values in module scope (per signed-in user) so rating / friends
 * do not flash placeholders during auth restoration.
 *
 * `userId` is the owner of the cached values. It is deliberately readable while
 * `useAuth()` is still resolving the session: during bootstrap `authUser` is null,
 * so any guard written as `cache.userId === authUser.id` can never match and the
 * HUD falls through to a placeholder. Reads below compare against the cache's own
 * owner instead, and only discard it once we know a *different* user signed in.
 */
const globalNavHudCache: {
  userId: string | null;
  ratingDisplay: string | null;
  friendCount: number | null;
} = {
  userId: null,
  ratingDisplay: null,
  friendCount: null,
};

interface GlobalNavProps {
  onNavigate?: (mode: AppMode) => void;
  onOpenAuth?: () => void;
  /**
   * Sign-out is the app's, not the nav's. App.tsx resets room recovery and
   * multiplayer state alongside the Supabase call, and a nav-local
   * `supabase.auth.signOut()` would skip all of it.
   */
  onSignOut?: () => void;
  currentMode?: AppMode;
  primaryArea?: PrimaryArea | null;
  accountPresentation?: 'compact' | 'avatar' | 'hidden';
  contextual?: boolean;
  onBack?: () => void;
  activeColor?: string; // Optional dynamic override
  /** Slightly shorter bar + padding for dense hub screens. */
  compactChrome?: boolean;
  /** Denser navy bar for mock-heavy screens; still uses the shared Racehorse atmosphere. */
  solidDarkChrome?: boolean;
}

// Desktop nav and the mobile bottom tab bar are driven by the SAME table
// (`APP_PRIMARY_TABS`) so they can't disagree about which tab is active — the
// two hand-maintained copies had drifted (audit §3 S4).

/**
 * `mode` navigates; its absence means sign out. `group` starts a new run of rows, divided from the one before it.
 * Privacy / Terms / Support live here rather than in a page footer, so the game screens stay footer-free.
 */
type AccountMenuItem = {
  label: string;
  mode?: AppMode;
  group?: 'legal' | 'session';
  /** What a click does when it is not a plain navigation (without `mode` or `action` it signs out). */
  action?: 'create-account' | 'leave-guest';
};

const ACCOUNT_MENU_ITEMS: AccountMenuItem[] = [
  { label: 'Profile', mode: 'stats' },
  { label: 'My games', mode: 'games' },
  { label: 'Settings', mode: 'settings' },
  { label: 'Privacy', mode: 'privacy', group: 'legal' },
  { label: 'Terms', mode: 'terms', group: 'legal' },
  { label: 'Support', mode: 'support', group: 'legal' },
  { label: 'Sign out', group: 'session' },
];

/**
 * A guest has no profile or account to sign out of: the way forward is creating one, and leaving throws the games away,
 * so it asks twice (docs/guest-play-design.md).
 */
const GUEST_ACCOUNT_MENU_ITEMS: AccountMenuItem[] = [
  { label: 'Create account', action: 'create-account' },
  { label: 'My games', mode: 'games' },
  { label: 'Settings', mode: 'settings' },
  { label: 'Privacy', mode: 'privacy', group: 'legal' },
  { label: 'Terms', mode: 'terms', group: 'legal' },
  { label: 'Support', mode: 'support', group: 'legal' },
  { label: 'Leave guest session', group: 'session', action: 'leave-guest' },
];

const LEAVE_GUEST_CONFIRM_LABEL = 'Leave and lose these games?';

export function GlobalNav(props: GlobalNavProps) {
  const chromeOwned = useContext(RouteChromeOwnedContext);
  if (chromeOwned) return <RouteChromeHintAdapter {...props} register={chromeOwned} />;
  return <GlobalNavChrome {...props} />;
}

function RouteChromeHintAdapter({
  activeColor, compactChrome, solidDarkChrome, register,
}: GlobalNavProps & { register: (hints: import('../presentation/routeChromeContext').RouteChromeHints | null) => void }) {
  useLayoutEffect(() => {
    register({ activeColor, compactChrome, solidDarkChrome });
    return () => register(null);
  }, [register, activeColor, compactChrome, solidDarkChrome]);
  return null;
}

function GlobalNavChrome({
  onNavigate,
  onOpenAuth,
  onSignOut,
  currentMode,
  primaryArea,
  accountPresentation = 'compact',
  contextual,
  onBack,
  activeColor,
  compactChrome,
  solidDarkChrome,
}: GlobalNavProps) {
  const { user: authUser, profile: authProfile, loading: authLoading } = useAuth();
  const authUserId = authUser?.id ?? null;
  const [friendCountOwnerId, setFriendCountOwnerId] = useState<string | null>(null);
  const [friendCountFetched, setFriendCountFetched] = useState<number | null>(null);
  if (authUserId !== friendCountOwnerId) {
    setFriendCountOwnerId(authUserId);
    setFriendCountFetched(null);
  }

  useEffect(() => {
    if (!authUser) {
      // Only a *settled* signed-out state clears the cache. While the session is
      // still being restored `authUser` is null but the user may well be signed
      // in, and wiping here is what left the HUD with nothing to fall back on.
      if (!authLoading) {
        globalNavHudCache.userId = null;
        globalNavHudCache.ratingDisplay = null;
        globalNavHudCache.friendCount = null;
      }
      return;
    }
    if (authUser.id !== globalNavHudCache.userId) {
      globalNavHudCache.friendCount = null;
    }
  }, [authUser, authLoading]);

  useEffect(() => {
    if (!authUser?.id) return;
    if (authProfile?.glicko_rating == null) return;
    globalNavHudCache.userId = authUser.id;
    globalNavHudCache.ratingDisplay = formatRating(Number(authProfile.glicko_rating));
  }, [authUser?.id, authProfile?.glicko_rating]);

  useEffect(() => {
    if (!authUser?.id) return;
    fetchFriends(authUser.id)
      .then(({ friends }) => {
        const n = friends.length;
        globalNavHudCache.userId = authUser.id;
        globalNavHudCache.friendCount = n;
        setFriendCountFetched(n);
      })
      .catch(() => {
        globalNavHudCache.userId = authUser.id;
        globalNavHudCache.friendCount = 0;
        setFriendCountFetched(0);
      });
  }, [authUser?.id]);

  /**
   * `—` means "signed out". `…` means "not resolved yet". Deriving either from
   * `!authUser` alone conflates the two: restoring a Supabase session is async
   * (and on a phone can take seconds, or stall on a token refresh), so a signed-in
   * user renders with `authUser === null` for the whole bootstrap window. That is
   * what put a bare `—` in the header for real logged-in accounts. Treat the
   * signed-out glyph as reachable only once auth has actually settled.
   */
  const authSettled = !authLoading;
  const cachedRating =
    globalNavHudCache.userId != null &&
    (authUser == null || globalNavHudCache.userId === authUser.id)
      ? globalNavHudCache.ratingDisplay
      : null;

  const rating =
    authProfile?.glicko_rating != null
      ? formatRating(Number(authProfile.glicko_rating))
      : cachedRating != null
        ? cachedRating
        : authSettled && !authUser
          ? '—'
          : '…';

  const cachedFriendCount =
    globalNavHudCache.userId != null &&
    (authUser == null || globalNavHudCache.userId === authUser.id)
      ? globalNavHudCache.friendCount
      : null;

  const friendCountDisplay =
    friendCountFetched !== null
      ? friendCountFetched
      : cachedFriendCount !== null
        ? cachedFriendCount
        : null;

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  // Leaving a guest session is a second tap; opening the menu again starts over.
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const isGuest = isGuestUser(authUser);
  const hideReview = hidesReviewSurfaces();
  const menuItems = (isGuest ? GUEST_ACCOUNT_MENU_ITEMS : ACCOUNT_MENU_ITEMS).filter(
    (item) => !(hideReview && item.mode === 'games'),
  );

  // Signing out mid-menu leaves the popup anchored to a "Sign In" trigger.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- closes the account menu when the user signs out mid-session
    if (!authUser) setAccountMenuOpen(false);
  }, [authUser]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [accountMenuOpen]);

  const initials = useMemo(() => {
    if (isGuest) return 'G';
    const username = authProfile?.username;
    if (!username) return authUser || !authSettled ? '?' : '→';
    const parts = username.replace(/[^a-zA-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    const init = parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
    return init || username.slice(0, 2).toUpperCase();
  }, [authProfile?.username, authUser, authSettled, isGuest]);

  // A guest's handle is a placeholder ("user_ab12cd34"); the nav calls them what they are.
  const displayName = isGuest ? 'Guest' : (authProfile?.username ?? (authUser || !authSettled ? 'Loading…' : 'Sign In'));

  const todayLabel = new Date().toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  }).toUpperCase();

  const isHome = currentMode === 'home' || !currentMode;
  const showStats = Boolean(authUser || (!authSettled && globalNavHudCache.userId));

  return (
    <nav 
      className={`rh-global-nav${contextual ? ' rh-global-nav--contextual' : ''}${accountPresentation === 'avatar' ? ' rh-global-nav--avatar' : ''} relative shrink-0 w-full z-50 h-[56px] ${compactChrome ? 'rh-nav--compact desk:h-[66px]' : 'desk:h-[78px]'}`}
      style={{
        boxSizing: 'border-box',
        overflow: 'visible',
        background: solidDarkChrome
          ? 'linear-gradient(180deg, rgba(0, 1, 4, 0.9), rgba(0, 1, 4, 0.76))'
          : 'linear-gradient(180deg, rgba(0, 1, 4, 0.72), rgba(0, 1, 4, 0.46))',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        boxShadow: solidDarkChrome
          ? 'inset 0 -1px 0 rgba(255, 255, 255, 0.05)'
          : 'inset 0 -1px 0 rgba(255, 255, 255, 0.035)',
        fontFamily: "'Outfit', system-ui, sans-serif",
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-[-26px] h-[40px]"
        style={{
          background: 'linear-gradient(180deg, rgba(2, 4, 10, 0.22) 0%, rgba(2, 4, 10, 0.08) 48%, rgba(2, 4, 10, 0) 100%)',
        }}
      />
      <div className={`rh-nav-inner relative flex h-full min-w-0 items-center justify-between gap-2 max-w-[1440px] mx-auto w-full px-3 desk:grid desk:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] desk:items-center ${compactChrome ? 'desk:px-7 desk:gap-4' : 'desk:px-9 desk:gap-6'}`}>
        {contextual && onBack && (
          <button type="button" className="rh-nav-context-back" onClick={onBack} aria-label="Back">
            <span aria-hidden="true">‹</span>
          </button>
        )}
        {/* Left: Brand & Identity */}
        <button
          type="button"
          aria-label="Racehorse home"
          className="rh-nav-brand flex min-w-0 shrink cursor-pointer items-center border-0 bg-transparent p-0 text-inherit desk:justify-self-start"
          onClick={() => onNavigate?.('home')}
        >
          <BrandLogo
            iconSize={compactChrome ? 40 : 44}
            showWordmark={false}
            borderColor={
              solidDarkChrome
                ? '#ffffff'
                : activeColor
                  ? `color-mix(in srgb, ${activeColor} 60%, transparent)`
                  : undefined
            }
          />
          <div
            className="rh-nav-wordmark uppercase text-white"
            style={{
              fontWeight: 900,
              // Outfit, matching BrandLogo — the wordmark on the loading screen
              // and every other branded surface. This asked for 'Montserrat',
              // which the app never loads (index.html fetches only Barlow
              // Condensed and Outfit), so the nav silently fell back to the
              // browser's generic sans-serif while the rest of the platform
              // rendered the real brand face.
              fontFamily: "'Outfit', system-ui, sans-serif",
            }}
          >
            RACEHORSE
          </div>
        </button>

        {/* Center Content Logic (The Switch) */}
        <div className={`rh-nav-center-desktop hidden min-w-0 items-center justify-center justify-self-center desk:flex desk:w-full ${compactChrome ? 'gap-6' : 'gap-8'}`}>
          {isHome ? (
            <div 
              className="uppercase"
              style={{ 
                fontSize: '13px', 
                fontWeight: 800, 
                letterSpacing: '0.2em', 
                color: 'var(--text-muted)'
              }}
            >
              {todayLabel}
            </div>
          ) : (
            <div className={`flex items-center ${compactChrome ? 'gap-6' : 'gap-8'}`}>
              {APP_PRIMARY_TABS.map((tab) => {
                const isActive = primaryArea !== undefined
                  ? primaryArea === tab.area
                  : tab.activeModes.includes(currentMode as AppMode);
                const accentColor = (isActive && activeColor) || APP_PRIMARY_TAB_COLORS[tab.label] || 'var(--tier-elite)';
                const textColor = isActive
                  ? (tab.label === 'Social' && activeColor ? 'var(--text-primary)' : accentColor)
                  : 'var(--text-muted)';

                return (
                  <button
                    key={tab.label}
                    onClick={() => onNavigate?.(tab.mode)}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={tab.comingSoon ? `${tab.label}, soon` : undefined}
                    className="rh-nav-tab relative py-2 transition-all"
                    style={{
                      // font-size lives in rh-mobile-chrome.css (.rh-nav-tab):
                      // an inline value cannot be narrowed by a media query,
                      // and the tabs must shrink on a narrow desktop row.
                      fontWeight: 700,
                      letterSpacing: '0.01em',
                      color: textColor,
                      opacity: isActive ? 1 : 0.82,
                    }}
                  >
                    {tab.label}
                    {tab.comingSoon && <span className="rh-soon-pill rh-soon-pill--inline" aria-hidden="true" />}
                    {isActive && (
                      <div
                        className={`rh-glow-underline rh-glow-underline--global-nav${compactChrome ? ' is-compact' : ''}`}
                        style={{ ['--rh-glow-underline-color' as string]: accentColor } as React.CSSProperties}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Side: Player Statistics */}
        <div className="rh-nav-stats flex min-w-0 shrink-0 items-center justify-end desk:justify-self-end">
          {/* Rating */}
          {showStats && <div className="rh-nav-stat-block rh-nav-rating flex items-center gap-3 px-5 py-2.5">
            <svg className="rh-nav-stat-icon" width="20" height="20" viewBox="0 0 24 24" fill={activeColor ?? 'var(--tier-elite)'} xmlns="http://www.w3.org/2000/svg">
              <path d="M12 3.7L14.4 8.6L19.8 9.4L15.9 13.2L16.8 18.6L12 16.1L7.2 18.6L8.1 13.2L4.2 9.4L9.6 8.6L12 3.7Z" />
            </svg>
            <div className="leading-tight">
              <div
                className="rh-nav-stat-value"
                style={{ fontWeight: 700, color: 'white' }}
              >
                {rating}
              </div>
              <div
                className="rh-nav-stat-label"
                style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)' }}
              >
                Rating
              </div>
            </div>
          </div>}

          {showStats && <div className="rh-nav-stat-divider rh-nav-rating-divider mx-1 h-[28px] w-px bg-white/5" aria-hidden="true" />}

          {/* Friends Count */}
          {showStats && <button
            type="button"
            onClick={() => onNavigate?.('friends')}
            className="rh-nav-stat-block rh-nav-friends flex items-center gap-3 px-5 py-2.5 cursor-pointer transition-opacity hover:opacity-80"
          >
            <svg className="rh-nav-stat-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M17 21V19C17 17.9391 16.5786 16.9217 15.8284 16.1716C15.0783 15.4214 14.0609 15 13 15H5C3.93913 15 2.92172 15.4214 2.17157 16.1716C1.42143 16.9217 1 17.9391 1 19V21" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M9 11C11.2091 11 13 9.20914 13 7C13 4.79086 11.2091 3 9 3C6.79086 3 5 4.79086 5 7C5 9.20914 6.79086 11 9 11Z" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div className="leading-tight text-left">
              <div
                className="rh-nav-stat-value"
                style={{ fontWeight: 700, color: 'white' }}
              >
                {friendCountDisplay !== null ? friendCountDisplay : authSettled && !authUser ? '—' : '…'}
              </div>
              <div
                className="rh-nav-stat-label"
                style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)' }}
              >
                Friends
              </div>
            </div>
          </button>}

          {showStats && <div className="rh-nav-stat-divider rh-nav-friends-divider mx-1 h-[28px] w-px bg-white/5" aria-hidden="true" />}

          <div className="rh-nav-user-block flex items-center gap-4 pl-5">
            <div className="rh-nav-account" ref={accountMenuRef}>
              {/* Avatar + handle + chevron are one control: the chevron has
                  always implied a menu, and on a phone the avatar is the only
                  part of it that renders, so it has to be the trigger too. */}
              <button
                type="button"
                onClick={() => {
                  if (!authUser) {
                    onOpenAuth?.();
                    return;
                  }
                  setConfirmingLeave(false);
                  setAccountMenuOpen((open) => !open);
                }}
                className="rh-nav-account-trigger"
                aria-label={authUser ? 'Account menu' : 'Sign in'}
                aria-haspopup={authUser ? 'menu' : undefined}
                aria-expanded={authUser ? accountMenuOpen : undefined}
              >
                <span className="rh-nav-account-avatar" aria-hidden="true">
                  <span
                    style={{ fontSize: '15px', fontWeight: 700, color: 'var(--tier-elite)', letterSpacing: '-0.02em' }}
                  >
                    {initials}
                  </span>
                </span>
                <span className="rh-nav-account-label">
                <span className="rh-nav-account-name" style={{ fontSize: '15px', fontWeight: 600, color: 'white' }}>
                  {displayName}
                </span>
                <svg
                  className="rh-nav-account-chevron"
                  width="14"
                  height="14"
                  viewBox="0 0 20 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path d="M5 7.5L10 12.5L15 7.5" stroke="var(--text-secondary)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                </span>
              </button>

              {authUser && accountMenuOpen && (
                <div className="rh-nav-account-menu" role="menu" aria-label="Account">
                  {menuItems.map((item, index) => (
                    <Fragment key={item.label}>
                      {item.group && item.group !== menuItems[index - 1]?.group && (
                        <div className="rh-nav-account-menu-divider" role="separator" />
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        className={['rh-nav-account-menu-item', item.group === 'legal' && 'rh-nav-account-menu-item--legal']
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => {
                          if (item.action === 'leave-guest' && !confirmingLeave) {
                            setConfirmingLeave(true);
                            return;
                          }
                          setAccountMenuOpen(false);
                          if (item.action === 'create-account') onOpenAuth?.();
                          else if (item.mode) onNavigate?.(item.mode);
                          else onSignOut?.();
                        }}
                      >
                        {item.action === 'leave-guest' && confirmingLeave ? LEAVE_GUEST_CONFIRM_LABEL : item.label}
                      </Button>
                    </Fragment>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}
