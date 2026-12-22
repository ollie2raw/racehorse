// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SinglePlayerHubScreen from './SinglePlayerHubScreen';

vi.mock('./useSinglePlayerHubStats', () => ({
  useSinglePlayerHubStats: () => ({ fritz: [], ghost: [] }),
}));
vi.mock('../ui/useDeferredAsset', () => ({ useDeferredAsset: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));

const props = { userId: null, onBack: vi.fn(), onNavigate: vi.fn() };

describe('SinglePlayerHubScreen', () => {
  it('shows Fritz, Ghost, and Journey (admin), Ghost navigating to its mode', () => {
    const onNavigate = vi.fn();
    render(<SinglePlayerHubScreen {...props} isAdmin onNavigate={onNavigate} />);

    expect(screen.getByRole('heading', { name: 'Play vs Fritz' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ghost Mode' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Journey' })).toBeTruthy();

    const [, ghostPlay] = screen.getAllByRole('button', { name: 'Play' });
    fireEvent.click(ghostPlay);
    expect(onNavigate).toHaveBeenCalledWith('ghostSetup');
  });

  it('leaves Journey out for non-admins on every platform: no locked card, no Coming Soon', () => {
    const { container } = render(<SinglePlayerHubScreen {...props} />);

    expect(screen.queryByRole('heading', { name: 'Journey' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Coming Soon' })).toBeNull();
    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(container.querySelector('.sp-solo-grid--pair')).not.toBeNull();
  });

  it('unlocks Journey with a real Start button for the admin account', () => {
    const onNavigate = vi.fn();
    render(<SinglePlayerHubScreen {...props} isAdmin onNavigate={onNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onNavigate).toHaveBeenCalledWith('journey');
  });

  it('no longer shows the "more modes coming soon" placeholder', () => {
    render(<SinglePlayerHubScreen {...props} />);
    expect(screen.queryByText(/more modes coming soon/i)).toBeNull();
  });

  it('the admin account sees Journey', () => {
    render(<SinglePlayerHubScreen {...props} isAdmin />);
    expect(screen.getByRole('heading', { name: 'Journey' })).toBeTruthy();
  });
});

