import { useEffect, useState } from 'react';

/** The part of the screen left visible while an on-screen keyboard is up, in layout-viewport pixels. */
export interface KeyboardViewport {
  top: number;
  height: number;
}

/** Shorter shrinks are browser chrome (URL bar, accessory strips), not a keyboard. */
const KEYBOARD_MIN_HEIGHT = 100;

/**
 * iOS (Safari and WKWebView) draws the keyboard over the page: the layout viewport and `dvh` keep their size and only
 * `window.visualViewport` shrinks. While `active`, returns the visible rectangle whenever a keyboard is taking part of it,
 * and null otherwise (no keyboard, pinch zoom, or no visualViewport). Layout only.
 */
export function useKeyboardViewport(active: boolean): KeyboardViewport | null {
  const [rect, setRect] = useState<KeyboardViewport | null>(null);

  useEffect(() => {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport;
    if (!active || !viewport) return;
    const update = () => {
      const covered = document.documentElement.clientHeight - viewport.height;
      const next = viewport.scale <= 1.01 && covered > KEYBOARD_MIN_HEIGHT
        ? { top: Math.max(0, Math.round(viewport.offsetTop)), height: Math.round(viewport.height) }
        : null;
      setRect((prev) => (prev?.top === next?.top && prev?.height === next?.height ? prev : next));
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      setRect(null);
    };
  }, [active]);

  return active ? rect : null;
}
