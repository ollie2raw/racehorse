// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ToastLiveRegion } from './ToastLiveRegion';

import socialRoutesSrc from '../routes/socialRoutes.tsx?raw';
import multiplayerRouteSrc from '../routes/multiplayerRoute.tsx?raw';

afterEach(cleanup);

describe('ToastLiveRegion', () => {
  it('mounts the polite status region even when there is no toast, so a later message is announced', () => {
    const { container } = render(<ToastLiveRegion toast="" />);
    const region = container.querySelector('[role="status"]')!;
    expect(region).not.toBeNull();
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('true');
    expect(region.querySelector('.toast')).toBeNull();
    expect(region.textContent).toBe('');
  });

  it('keeps the same region element when the text arrives, with the .toast box inside it', () => {
    const { container, rerender } = render(<ToastLiveRegion toast="" />);
    const before = container.querySelector('[role="status"]');
    rerender(<ToastLiveRegion toast="Blocked" />);
    const after = container.querySelector('[role="status"]');
    expect(after).toBe(before);
    expect(after!.querySelector('.toast')?.textContent).toBe('Blocked');
  });

  it('the feed, profile and multiplayer routes render the toast only through ToastLiveRegion', () => {
    for (const src of [socialRoutesSrc, multiplayerRouteSrc]) {
      expect(src).not.toContain('className="toast"');
      expect(src).toContain('<ToastLiveRegion');
    }
  });
});
