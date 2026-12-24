// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { User } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyPlayerIdentityModel } from '../identity/playerIdentityNormalization';
import type { PlayerIdentityModel } from '../identity/playerIdentityTypes';
import PublicProfileScreen from './PublicProfileScreen';

const { identityState } = vi.hoisted(() => ({
  identityState: { current: null as { model: PlayerIdentityModel; loading: boolean; error: string | null } | null },
}));
vi.mock('../identity/usePlayerIdentityModel', () => ({ usePlayerIdentityModel: () => identityState.current }));
vi.mock('../friends/friendsApi', () => ({ sendFriendRequest: vi.fn() }));

function fresh(isCurrentUser: boolean): PlayerIdentityModel {
  const base = createEmptyPlayerIdentityModel(100);
  return {
    ...base,
    subject: { ...base.subject, userId: 'p-1', username: 'Newcomer', isCurrentUser, friendshipStatus: isCurrentUser ? 'self' : 'none' },
    sourceStatus: { ...base.sourceStatus, public_profile: 'ready' },
  };
}
const user = { id: 'viewer' } as User;
const base = { username: 'Newcomer', user, onClose: vi.fn(), showToast: vi.fn() };
afterEach(cleanup);

describe('Public profile cold start', () => {
  it('your own profile with no rated games invites the first one instead of a wall of dashes', () => {
    identityState.current = { model: fresh(true), loading: false, error: null };
    const onPlay = vi.fn();
    render(<PublicProfileScreen {...base} onPlay={onPlay} />);
    expect(screen.getByText('No rated games yet.')).toBeInTheDocument();
    expect(screen.queryByText(/human wins/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play vs Fritz' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it("another player's empty profile says so plainly and does not nag the viewer to play", () => {
    identityState.current = { model: fresh(false), loading: false, error: null };
    render(<PublicProfileScreen {...base} onPlay={vi.fn()} />);
    expect(screen.getByText('Newcomer has no rated games yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play vs Fritz' })).toBeNull();
  });
});
