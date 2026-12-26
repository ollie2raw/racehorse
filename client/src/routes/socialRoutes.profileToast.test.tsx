// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AppRoutesAuthProps,
  AppRoutesNavigationProps,
  AppRoutesShellProps,
  AppRoutesSocialProps,
} from '../appRouteTypes';

vi.mock('../multiplayer/PublicProfileScreenLobbyBridge', () => ({
  default: () => <div data-testid="profile" />,
}));

const { ProfileRoute } = await import('./socialRoutes');

afterEach(cleanup);

async function mount(toast: string | null) {
  const shell = { withAuthModals: (node: React.ReactNode) => node, appRootClassName: 'app' } as unknown as AppRoutesShellProps;
  const navigation = { setAppMode: vi.fn() } as unknown as AppRoutesNavigationProps;
  const auth = { authUser: { id: 'me' }, handleOpenAuthModal: vi.fn() } as unknown as AppRoutesAuthProps;
  const social = {
    showToast: vi.fn(),
    toast,
    profileTarget: 'someone',
    setProfileTarget: vi.fn(),
    profileOriginMode: null,
    setProfileOriginMode: vi.fn(),
  } as unknown as AppRoutesSocialProps;
  render(<ProfileRoute shell={shell} navigation={navigation} auth={auth} social={social} />);
  await screen.findByTestId('profile', undefined, { timeout: 4000 });
}

describe('the Profile route toast', () => {
  it('shows the app toast so Block, Unblock and Report outcomes are visible', async () => {
    await mount('Player blocked.');
    expect(screen.getByText('Player blocked.')).toHaveClass('toast');
  });

  it('renders no toast element when there is no message', async () => {
    await mount(null);
    expect(document.querySelector('.toast')).toBeNull();
  });
});
