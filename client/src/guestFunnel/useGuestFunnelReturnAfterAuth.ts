import { useEffect } from 'react';
import { isAnonymousUser } from '../auth/guestSession';
import { hasPendingReturnPath } from '../auth/returnPath';
import { track } from '../lib/analytics';
import { clearGuestTrial, takeFunnelReturn, type FunnelReturnMode } from './guestFunnelStorage';

/** Screens a visitor may be on when their account appears: the landing (email-confirmation tab) or the setup screen they were sent to. */
const MOVABLE_FROM = ['home', 'botSetup'];

/**
 * Once a permanent account is signed in, consumes the funnel's return marker exactly once and, when the visitor is on a
 * movable screen, takes them to the Daily Fritz or Puzzle Rush hub. Anywhere else the marker is discarded and they stay put.
 * With the flag off it does nothing at all, not even read storage.
 */
export function useGuestFunnelReturnAfterAuth(params: {
  enabled: boolean;
  user: { is_anonymous?: boolean } | null;
  loading: boolean;
  appMode: string;
  onReturn: (mode: FunnelReturnMode) => void;
}): void {
  const { enabled, user, loading, appMode, onReturn } = params;
  const signedIn = Boolean(user) && !isAnonymousUser(user);
  useEffect(() => {
    if (!enabled || loading || !signedIn) return;
    clearGuestTrial();
    const mode = takeFunnelReturn();
    // A stored player-profile return path (#742) was set by an explicit invite tap and wins: this effect runs before App's own
    // return-path effect (children first), so the entry is still there to see. The funnel marker is already consumed above.
    if (hasPendingReturnPath()) return;
    if (!mode || !MOVABLE_FROM.includes(appMode) || appMode === mode) return;
    track('guest_funnel_return_applied', { surface: mode === 'dailyFritz' ? 'daily_fritz' : 'puzzle_rush' });
    onReturn(mode);
    // appMode and onReturn are read only at the moment of sign-in; re-running would find the entry already consumed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, loading, signedIn]);
}

/**
 * Renders nothing; mounted only when the funnel flag is on (`{GUEST_PLAY_FUNNEL_ON ? <GuestFunnelReturnBridge .../> : null}`), so a
 * build without the flag carries none of this code.
 */
export function GuestFunnelReturnBridge(props: Omit<Parameters<typeof useGuestFunnelReturnAfterAuth>[0], 'enabled'>): null {
  useGuestFunnelReturnAfterAuth({ ...props, enabled: true });
  return null;
}
