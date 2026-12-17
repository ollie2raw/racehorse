// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { hidesReviewSurfaces } from './reviewSurface';

describe('hidesReviewSurfaces', () => {
  it('hides review in the native app by default (flag missing)', () => {
    expect(hidesReviewSurfaces(true, undefined)).toBe(true);
  });

  it('shows it in the native app only when the flag is exactly "true"', () => {
    expect(hidesReviewSurfaces(true, 'true')).toBe(false);
    for (const off of ['false', 'TRUE', '1', 'yes', '', true, null]) expect(hidesReviewSurfaces(true, off)).toBe(true);
  });

  it('never hides it on the web, whatever the flag says', () => {
    expect(hidesReviewSurfaces(false, undefined)).toBe(false);
    expect(hidesReviewSurfaces(false, 'false')).toBe(false);
  });

  it('defaults to the web behaviour in a browser (tests run as web)', () => {
    expect(hidesReviewSurfaces()).toBe(false);
  });
});

describe('hidesReviewSurfaces native detection', () => {
  afterEach(() => { delete (window as unknown as { Capacitor?: unknown }).Capacitor; });

  it('reads window.Capacitor the way Capacitor.isNativePlatform does', () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    expect(hidesReviewSurfaces(undefined, undefined)).toBe(true);
    expect(hidesReviewSurfaces(undefined, 'true')).toBe(false);
    (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => false };
    expect(hidesReviewSurfaces(undefined, undefined)).toBe(false);
  });
});
