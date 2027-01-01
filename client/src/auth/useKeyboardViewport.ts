import { useEffect, useState, type CSSProperties } from 'react';

/**
 * iOS (Safari and WKWebView) draws the keyboard over the page: the layout viewport and `dvh` keep their size and only
 * `window.visualViewport` shrinks. While `active`, returns the style that fits a fixed overlay into the visible area
 * whenever a keyboard takes part of the screen, and undefined otherwise (no keyboard, pinch zoom, small browser-chrome
 * changes, or no visualViewport). Layout only.
 */
export function useKeyboardViewport(active: boolean) {
  const [style, setStyle] = useState<CSSProperties>();

  useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return;
    const update = () => setStyle(
      view.scale <= 1.01 && document.documentElement.clientHeight - view.height > 100
        ? { top: view.offsetTop, height: view.height }
        : undefined,
    );
    update();
    view.addEventListener('resize', update);
    view.addEventListener('scroll', update);
    return () => {
      view.removeEventListener('resize', update);
      view.removeEventListener('scroll', update);
    };
  }, [active]);

  return style;
}
