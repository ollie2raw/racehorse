import { Suspense, useSyncExternalStore } from 'react';
import { ScreenLoader } from '../ui/ScreenLoader';
import { DailyLoadingScreen } from '../ui/DailyLoadingScreen';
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
  const { appMode, setAppMode } = appRoutesProps.navigation;
  const daily = appMode === 'dailyFritz' ? 'fritz' : appMode === 'puzzleRush' ? 'rush' : null;
  const fallback = daily ? (
    <div className={appRoutesProps.shell.appRootClassName}>
      <DailyLoadingScreen daily={daily} onBack={() => setAppMode('home')} />
    </div>
  ) : <ScreenLoader label="Loading…" />;

  return (
    <Suspense fallback={fallback}>
      <AppRoutes {...appRoutesProps} />
    </Suspense>
  );
}
