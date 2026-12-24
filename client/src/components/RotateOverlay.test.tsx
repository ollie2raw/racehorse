import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RotateOverlay } from './RotateOverlay';

function setHistoryLength(value: number) {
  Object.defineProperty(window.history, 'length', { configurable: true, value });
}

afterEach(() => {
  vi.restoreAllMocks();
  // Remove the own-property override so the real getter is visible again.
  delete (window.history as unknown as { length?: number }).length;
});

describe('RotateOverlay', () => {
  it('tells the player to rotate and, with history, goes back exactly once', () => {
    setHistoryLength(3);
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    render(<RotateOverlay />);
    expect(screen.getByRole('heading', { name: 'Rotate to Play' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('with no history (a direct load) goes Home through the route listener instead of doing nothing', () => {
    setHistoryLength(1);
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const replace = vi.spyOn(window.history, 'replaceState');
    const popped = vi.fn();
    window.addEventListener('popstate', popped);
    render(<RotateOverlay />);
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    window.removeEventListener('popstate', popped);
    expect(back).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith(window.history.state, '', '/');
    expect(popped).toHaveBeenCalledTimes(1);
  });

  it('can omit the exit (rated multiplayer must not offer a silent leave)', () => {
    render(<RotateOverlay showExit={false} />);
    expect(screen.queryByRole('button', { name: 'Go back' })).toBeNull();
  });
});
