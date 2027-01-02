import { Suspense, useSyncExternalStore } from 'react';
import { ScreenLoader } from '../ui/ScreenLoader';
import { FriendInvitePopupOverlay } from '../AppOverlays';
import { useAppRoutesInput } from '../useAppRoutesInput';
import { useAppRoutesProps } from '../useAppRoutesProps';
import type { UseAppRoutesPropsSource } from '../useAppRoutesProps';
import type { FriendInviteState } from './runtime/friendInviteRuntime';
import {
  EMPTY_ROUTE_PROPS,
  getGameSnapshot,
  subscribeGameSnapshot,
} from './multiplayerGameSnapshot';
import { retryableLazy } from '../routes/retryableLazy';

const AppRoutes = retryableLazy(() => import('../AppRoutes'));
const DailyRouteLoader = retryableLazy(() => import('../ui/DailyLoadingScreen'));

function renderAppRoutesFallback({ navigation, shell }: ReturnType<typeof useAppRoutesProps>) {
  const { appMode, setAppMode } = navigation;
  const daily = appMode === 'dailyFritz' ? 'fritz' : appMode === 'puzzleRush' ? 'rush' : null;
  if (!daily) return <ScreenLoader />;
  return (
    <Suspense fallback={null}>
      <div className={shell.appRootClassName}>
        <DailyRouteLoader daily={daily} onBack={() => setAppMode('home')} />
      </div>
    </Suspense>
  );
}

export type AppRoutesGamePropsHostSource = Omit<
  UseAppRoutesPropsSource,
  keyof typeof EMPTY_ROUTE_PROPS | 'isRoomHost' | 'friendInvitePopup' | 'actionError' | 'state' | 'startGame'
> & {
  fallbackIsRoomHost: boolean;
  friendInvite: FriendInviteState;
};

type AppRoutesGamePropsHostProps = {
  source: AppRoutesGamePropsHostSource;
};

export function AppRoutesGamePropsHost({ source }: AppRoutesGamePropsHostProps) {
  'use no memo'; // Keep the route shell within the initial bundle budget.

  const gameSnapshot = useSyncExternalStore(subscribeGameSnapshot, getGameSnapshot, getGameSnapshot);
  const routeProps =
    source.routeBundles.social.joinedRoom
      ? gameSnapshot.routeProps
      : { ...EMPTY_ROUTE_PROPS, isRoomHost: source.fallbackIsRoomHost };

  const friendInvitePopup = (
    <FriendInvitePopupOverlay
      invite={source.friendInvite}
      joining={routeProps.pendingUiAction === 'join'}
    />
  );

  const appRoutesInput = useAppRoutesInput({
    ...source,
    ...routeProps,
    isRoomHost: routeProps.isRoomHost,
    friendInvitePopup,
    actionError: routeProps.actionError,
    state: routeProps.state,
    startGame: routeProps.startGame,
  });

  const appRoutesProps = useAppRoutesProps(appRoutesInput);

  return (
    <Suspense fallback={renderAppRoutesFallback(appRoutesProps)}>
      <AppRoutes {...appRoutesProps} />
    </Suspense>
  );
}
