// @vitest-environment jsdom
/**
 * A signed-out visitor on the Puzzle Rush hub. The server answers /api/puzzle-rush/start with 401 for them, which
 * used to surface as dead red text ("Sign in to continue.") with no way to act on it, and the nav Sign In did nothing.
 * Mocked at the network boundary (the api client), real screen + hub + nav.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let authUser: { id: string } | null = null;
const client = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }));

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: authUser, profile: authUser ? { username: 'tester' } : null, loading: false }),
  isTemporaryUsername: () => false,
}));
vi.mock('../api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), apiGet: client.apiGet, apiPost: client.apiPost }));

import { PuzzleRushScreen } from './PuzzleRushScreen';

const unauthorized = { data: null, error: 'Sign in to continue.', errorCode: 'auth_required', status: 401 };

function mount(onOpenAuth = vi.fn()) {
  render(<PuzzleRushScreen onBack={vi.fn()} onNavigate={vi.fn()} onOpenAuth={onOpenAuth} />);
  return onOpenAuth;
}

beforeEach(() => {
  authUser = null;
  client.apiGet.mockReset().mockResolvedValue(unauthorized);
  client.apiPost.mockReset().mockResolvedValue(unauthorized);
});
afterEach(cleanup);

describe('Puzzle Rush hub, signed out', () => {
  it('offers "Sign in to play", which opens the auth modal', () => {
    const onOpenAuth = mount();
    fireEvent.click(screen.getByRole('button', { name: /sign in to play/i }));
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
  });

  it('does not make a doomed start request, and shows no dead "Sign in to continue." text', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: /sign in to play/i }));
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(client.apiPost).not.toHaveBeenCalledWith('/api/puzzle-rush/start', expect.anything());
    expect(screen.queryByText('Sign in to continue.')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the nav Sign In opens the auth modal', () => {
    const onOpenAuth = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
  });

  it('whatever it says on a 401, a sign-in action stays available (never dead text alone)', async () => {
    mount();
    const cta = screen.queryByRole('button', { name: /sign in to play/i });
    expect(cta).not.toBeNull();
    fireEvent.click(cta!);
    await waitFor(() => expect(screen.queryAllByRole('button', { name: /sign in/i }).length).toBeGreaterThan(0));
  });

  it('a signed-in player still gets "Start Puzzle Rush" and the real start request', async () => {
    authUser = { id: 'user-a' };
    client.apiGet.mockResolvedValue({ data: { ok: true, runDate: '2026-07-10', personalBest: null, streakDays: 0, playedToday: false, officialRunComplete: false }, error: null, status: 200 });
    client.apiPost.mockResolvedValue({ data: null, error: 'stop here', status: 500 });
    const onOpenAuth = mount();
    expect(screen.queryByRole('button', { name: /sign in to play/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /start puzzle rush/i }));
    await waitFor(() => expect(client.apiPost).toHaveBeenCalledWith('/api/puzzle-rush/start', expect.anything()));
    expect(onOpenAuth).not.toHaveBeenCalled();
  });
});
