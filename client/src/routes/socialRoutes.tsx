import { Suspense } from 'react';
import { ScreenLoader } from '../ui/ScreenLoader';
import { ToastLiveRegion } from '../ui/ToastLiveRegion';
import { ErrorBoundary } from '../components/ErrorBoundary';
import type {
  AppRoutesShellProps,
  AppRoutesNavigationProps,
  AppRoutesAuthProps,
  AppRoutesSocialProps,
} from '../appRouteTypes';
import { isSpectatorModeEnabled } from '../config/spectatorModeFeature';
import { isGuestUser } from '../auth/guestSession';
import { retryableLazy } from './retryableLazy';

const RatingHistoryPage = retryableLazy(() => import('../ranking/RatingHistoryPage'));
const GamesPage = retryableLazy(() => import('../games/GamesPage'));
const StatsScreen = retryableLazy(() => import('../stats/StatsScreen'));
const SettingsScreen = retryableLazy(() => import('../screens/SettingsScreen'));
const FriendsScreenLobbyBridge = retryableLazy(() => import('../multiplayer/FriendsScreenLobbyBridge'));
const ActivityFeedLobbyBridge = retryableLazy(() => import('../multiplayer/ActivityFeedLobbyBridge'));
const LeaderboardScreen = retryableLazy(() => import('../social/LeaderboardScreen'));
const PublicProfileScreenLobbyBridge = retryableLazy(
  () => import('../multiplayer/PublicProfileScreenLobbyBridge'),
);

export const spectatorModeEnabled = isSpectatorModeEnabled();
export const LiveNowScreen = spectatorModeEnabled
  ? retryableLazy(() => import('../live/LiveNowScreen'))
  : null;

export function LiveNowRoute({
  shell,
  navigation,
  social,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  social: AppRoutesSocialProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { socket, connect } = social;
  if (!LiveNowScreen) return withAuthModals(<div className={appRootClassName} />);
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="live-now">
      <Suspense fallback={<ScreenLoader label="Loading Live Now…" />}>
        <LiveNowScreen socket={socket} connect={connect} onBack={() => setAppMode('home')} />
      </Suspense>
      </ErrorBoundary>
    </div>,
  );
}

export function RatingHistoryRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, authProfile } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="rating-history">
      <Suspense fallback={<ScreenLoader label="Loading Rating History…" />}>
        <RatingHistoryPage
          userId={authUser?.id ?? null}
          username={authProfile?.username ?? null}
          onBack={() => setAppMode('home')}
          onOpenGames={() => setAppMode('games')}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

/** The player's saved games: archive, stats, filters, and review (Phase 5 of the post-game review programme). */
export function GamesRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, handleOpenAuthModal } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="games">
        <Suspense fallback={<ScreenLoader label="Loading your games…" />}>
          <GamesPage
            signedIn={Boolean(authUser?.id)}
            isGuest={isGuestUser(authUser)}
            onOpenAuth={handleOpenAuthModal}
            onBack={() => setAppMode('home')}
          />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function FriendsRoute({
  shell,
  navigation,
  auth,
  social,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  social: AppRoutesSocialProps;
}) {
  const { withAuthModals, appRootClassName, friendInvitePopup } = shell;
  const { setAppMode } = navigation;
  const { authUser, authProfile } = auth;
  const { socket, joinedRoom, showToast, setProfileTarget, setProfileOriginMode } = social;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="friends">
      <Suspense fallback={<ScreenLoader label="Loading Friends…" />}>
        <FriendsScreenLobbyBridge
          open={true}
          user={authUser}
          socket={socket}
          joinedRoom={joinedRoom}
          currentUsername={authProfile?.username ?? ''}
          showToast={showToast}
          onClose={() => setAppMode('home')}
          onViewProfile={(username) => {
            setProfileTarget(username);
            setProfileOriginMode('friends');
            setAppMode('profile');
          }}
        />
      </Suspense>
      </ErrorBoundary>
      {friendInvitePopup}
    </div>
  );
}

export function StatsRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, authProfile, handleOpenAuthModal, handleSignOut } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="stats">
      <Suspense fallback={<ScreenLoader label="Loading Stats…" />}>
        <StatsScreen
          open={true}
          user={authUser}
          profile={authProfile}
          onClose={() => setAppMode('home')}
          onNavigate={setAppMode}
          onOpenAuth={handleOpenAuthModal}
          onSignOut={handleSignOut}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function SettingsRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const {
    authUser,
    authProfile,
    handleOpenAuthModal,
    handleSignOut,
    handleSaveUsername,
    handleDeleteAccount,
    updatePassword,
    updateEmail,
  } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="settings">
        <Suspense fallback={<ScreenLoader label="Loading Settings…" />}>
          <SettingsScreen
            authUser={authUser}
            authProfile={authProfile}
            onNavigate={setAppMode}
            onOpenAuth={handleOpenAuthModal}
            onSignOut={handleSignOut}
            onSaveUsername={handleSaveUsername}
            onUpdatePassword={updatePassword}
            onUpdateEmail={updateEmail}
            onDeleteAccount={handleDeleteAccount}
          />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function FeedRoute({
  shell,
  navigation,
  auth,
  social,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  social: AppRoutesSocialProps;
}) {
  const { withAuthModals, appRootClassName, friendInvitePopup } = shell;
  const { setAppMode } = navigation;
  const { handleOpenAuthModal, handleSignOut, authUser } = auth;
  const {
    socket,
    connect,
    showToast,
    outboundChallenge,
    clearOutboundChallenge,
    setProfileTarget,
    setProfileOriginMode,
    toast,
  } = social;
  return withAuthModals(
    <div className={appRootClassName}>
      <ToastLiveRegion toast={toast} />
      <ErrorBoundary context="feed">
      <Suspense fallback={<ScreenLoader label="Loading Feed…" />}>
        <ActivityFeedLobbyBridge
          user={authUser}
          socket={socket}
          connect={connect}
          showToast={showToast}
          outboundChallenge={outboundChallenge}
          clearOutboundChallenge={clearOutboundChallenge}
          onViewProfile={(username) => {
            setProfileTarget(username);
            setProfileOriginMode('feed');
            setAppMode('profile');
          }}
          onClose={() => setAppMode('home')}
          onNavigateToFriends={() => setAppMode('friends')}
          onNavigate={setAppMode}
          onOpenAuth={handleOpenAuthModal}
          onSignOut={handleSignOut}
        />
      </Suspense>
      </ErrorBoundary>
      {friendInvitePopup}
    </div>
  );
}

export function LeaderboardRoute({
  shell,
  navigation,
  auth,
  social,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  social: AppRoutesSocialProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser } = auth;
  const { setProfileTarget, setProfileOriginMode } = social;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="leaderboard">
      <Suspense fallback={<ScreenLoader label="Loading Leaderboard…" />}>
        <LeaderboardScreen
          user={authUser}
          onViewProfile={(username) => {
            setProfileTarget(username);
            setProfileOriginMode('leaderboard');
            setAppMode('profile');
          }}
          onClose={() => setAppMode('feed')}
          onPlay={() => setAppMode('botSetup')}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function ProfileRoute({
  shell,
  navigation,
  auth,
  social,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  social: AppRoutesSocialProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, handleOpenAuthModal } = auth;
  const {
    showToast,
    toast,
    profileTarget,
    setProfileTarget,
    profileOriginMode,
    setProfileOriginMode,
  } = social;
  return withAuthModals(
    <div className={appRootClassName}>
      <ToastLiveRegion toast={toast} />
      <ErrorBoundary context="profile">
      <Suspense fallback={<ScreenLoader label="Loading Profile…" />}>
        <PublicProfileScreenLobbyBridge
          username={profileTarget ?? ''}
          user={authUser}
          showToast={showToast}
          onClose={() => {
            setProfileTarget(null);
            const nextMode = profileOriginMode ?? 'home';
            setProfileOriginMode(null);
            setAppMode(nextMode);
          }}
          onOpenAuth={handleOpenAuthModal}
          onChallenge={() => setAppMode('multiplayer')}
          onPlay={() => setAppMode('botSetup')}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}
