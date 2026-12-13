// @vitest-environment jsdom
/**
 * The real PuzzleRushRoute must hand the app's real "open the auth modal" handler through to a signed-out hub, so
 * both the hub CTA and the nav Sign In reach it. Real route + real screen; only the network and auth state are faked.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesAuthProps, AppRoutesNavigationProps, AppRoutesShellProps } from '../appRouteTypes';

const client = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }));

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: null, profile: null, loading: false }),
  isTemporaryUsername: () => false,
}));
vi.mock('../api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), apiGet: client.apiGet, apiPost: client.apiPost }));

const { PuzzleRushRoute } = await import('./soloPlayRoutes');
// The route lazy-loads the screen. Resolve that module before any test renders so React.lazy settles from cache
// instead of racing a cold dev-transform of the whole screen against findBy's timeout.
await import('../puzzleRush/PuzzleRushScreen');

const unauthorized = { data: null, error: 'Sign in to continue.', errorCode: 'auth_required', status: 401 };

function setup() {
  const handleOpenAuthModal = vi.fn();
  const setAppMode = vi.fn();
  render(
    <PuzzleRushRoute
      shell={{ withAuthModals: (node: React.ReactNode) => node, appRootClassName: 'app' } as unknown as AppRoutesShellProps}
      navigation={{ setAppMode } as unknown as AppRoutesNavigationProps}
      auth={{ handleOpenAuthModal, handleSignOut: vi.fn(), authUser: null } as unknown as AppRoutesAuthProps}
    />,
  );
  return { handleOpenAuthModal, setAppMode };
}

beforeEach(() => {
  client.apiGet.mockReset().mockResolvedValue(unauthorized);
  client.apiPost.mockReset().mockResolvedValue(unauthorized);
});
afterEach(cleanup);

describe('Puzzle Rush route, signed out', () => {
  it('the hub "Sign in to play" opens the app auth modal', async () => {
    const { handleOpenAuthModal } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /sign in to play/i }));
    expect(handleOpenAuthModal).toHaveBeenCalledTimes(1);
    expect(client.apiPost).not.toHaveBeenCalledWith('/api/puzzle-rush/start', expect.anything());
  });

  it('the nav Sign In opens the app auth modal', async () => {
    const { handleOpenAuthModal } = setup();
    await screen.findByRole('button', { name: /sign in to play/i });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(handleOpenAuthModal).toHaveBeenCalledTimes(1);
  });

  it('Back still returns Home', async () => {
    const { setAppMode } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /back to home/i }));
    expect(setAppMode).toHaveBeenCalledWith('home');
  });
});
