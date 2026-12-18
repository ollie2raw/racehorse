// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** On a build that hides review surfaces (the iOS default) the account menu has no "My games" entry; on the web it does. */

const mockAuth = vi.fn();
const hides = vi.fn();
vi.mock('../auth/useAuth', () => ({ useAuth: () => mockAuth() }));
vi.mock('../friends/friendsApi', () => ({ fetchFriends: () => new Promise(() => {}) }));
vi.mock('./BrandLogo', () => ({ BrandLogo: () => null }));
vi.mock('./nav/AppBottomTabBar', () => ({ AppBottomTabBar: () => null }));
vi.mock('../config/reviewSurface', () => ({ hidesReviewSurfaces: () => hides() }));

const { GlobalNav } = await import('./GlobalNav');

const signedIn = {
  user: { id: 'user-1', email: 'qa@racehorse.test' },
  profile: { id: 'user-1', username: 'oliver', glicko_rating: 1500 },
  loading: false,
};
const labels = () => screen.getAllByRole('menuitem').map((item) => item.textContent);
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: /account menu/i }));

describe('GlobalNav account menu and review surfaces', () => {
  beforeEach(() => {
    mockAuth.mockReset();
    mockAuth.mockReturnValue(signedIn);
    hides.mockReset();
  });

  it('keeps "My games" when review is shown', () => {
    hides.mockReturnValue(false);
    render(<GlobalNav />);
    openMenu();
    expect(labels()).toContain('My games');
  });

  it('drops "My games" when review is hidden, and keeps everything else', () => {
    hides.mockReturnValue(true);
    render(<GlobalNav />);
    openMenu();
    expect(labels()).toEqual(['Profile', 'Settings', 'Privacy', 'Terms', 'Support', 'Sign out']);
  });
});
