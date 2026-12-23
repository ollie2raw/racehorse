import { useEffect } from 'react';
import { isAnonymousUser } from './guestSession';
import { takeReturnPath } from './returnPath';

/**
 * Once a permanent account is signed in, consumes the stored return path exactly once. It navigates only when the app
 * is on its default landing (`home` at `/`); on any other route the path is discarded and the visitor stays put.
 */
export function useReturnPathAfterAuth(params: {
  user: { is_anonymous?: boolean } | null;
  loading: boolean;
  appMode: string;
  onReturn: (username: string) => void;
}): void {
  const { user, loading, appMode, onReturn } = params;
  const signedIn = Boolean(user) && !isAnonymousUser(user);
  useEffect(() => {
    if (loading || !signedIn) return;
    const path = takeReturnPath();
    if (!path || appMode !== 'home') return;
    if ((window.location.pathname.replace(/\/+$/, '') || '/') !== '/') return;
    onReturn(decodeURIComponent(path.slice('/players/'.length).replace(/\/$/, '')));
    // appMode and onReturn are read only at the moment of sign-in; re-running would find the entry already consumed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, signedIn]);
}
