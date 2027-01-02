import { Suspense } from 'react';
import { DailyFritzScreen } from './screenPrefetch';
import { DailyLoadingScreen } from '../ui/DailyLoadingScreen';
import { ScreenLoader } from '../ui/ScreenLoader';
import { ErrorBoundary } from '../components/ErrorBoundary';
import type {
  AppRoutesShellProps,
  AppRoutesNavigationProps,
  AppRoutesAuthProps,
  AppRoutesGhostProps,
  AppRoutesSocialProps,
} from '../appRouteTypes';
import { retryableLazy } from './retryableLazy';

const DailyFritzLeaderboardRouteScreen = retryableLazy(
  () => import('../dailyFritz/DailyFritzLeaderboardRoute'),
);

export function DailyFritzRoute({
  shell,
  navigation,
  auth,
  ghost,
  social,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  ghost: AppRoutesGhostProps;
  social: AppRoutesSocialProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, authProfile, refreshAuthProfile, applyProfilePatch, setAuthModalOpen, handleSignOut, ensureGuestSession } = auth;
  const { ghostProfile, setGhostProfile } = ghost;
  const { socket } = social;
  return withAuthModals(
    <div className={appRootClassName}>
      <Suspense fallback={<DailyLoadingScreen daily="fritz" onBack={() => setAppMode('home')} />}>
        <ErrorBoundary context="daily-fritz">
        <DailyFritzScreen
          user={authUser}
          profile={authProfile}
          socket={socket}
          ghostProfile={ghostProfile}
          onGhostProfileChange={setGhostProfile}
          onProfileRefresh={refreshAuthProfile}
          onProfilePatch={applyProfilePatch}
          onOpenAuth={() => setAuthModalOpen(true)}
          ensureGuestSession={ensureGuestSession}
          onSignOut={handleSignOut}
          onBack={() => setAppMode('home')}
          onNavigate={setAppMode}
        />
        </ErrorBoundary>
      </Suspense>
    </div>
  );
}

export function DailyFritzLeaderboardRoute({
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
  const { authUser, authProfile, setAuthModalOpen, handleSignOut } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <Suspense fallback={<ScreenLoader label="Loading Daily Fritz Leaderboard…" />}>
        <ErrorBoundary context="daily-fritz-leaderboard">
        <DailyFritzLeaderboardRouteScreen
          user={authUser}
          profile={authProfile}
          onClose={() => setAppMode('dailyFritz')}
          onNavigate={setAppMode}
          onOpenAuth={() => setAuthModalOpen(true)}
          onSignOut={handleSignOut}
        />
        </ErrorBoundary>
      </Suspense>
    </div>
  );
}
