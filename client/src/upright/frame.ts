// Phone website, held upright (spike, VITE_WEB_UPRIGHT_ROTATE): the app runs in one same-origin frame sized long side by short side and turned
// 90 degrees, so inside it media queries, viewport units and pointer coordinates are native landscape. Turning the phone only changes the
// frame's CSS, so the app is never reloaded. This file runs in the outer page, which must not load the app itself.

const INSET = (side: string) => `env(safe-area-inset-${side},0px)`;
const HEIGHT = `100dvh - ${INSET('top')} - ${INSET('bottom')}`;
const WIDTH = `100vw - ${INSET('left')} - ${INSET('right')}`;

const FRAME_CSS = `
html,body{margin:0;height:100%;overflow:hidden;background:#0b0705}
iframe{position:fixed;border:0;top:${INSET('top')};left:${INSET('left')};width:calc(${WIDTH});height:calc(${HEIGHT})}
@media (orientation:portrait){iframe{left:calc(100vw - ${INSET('right')});width:calc(${HEIGHT});height:calc(${WIDTH});transform-origin:0 0;transform:rotate(90deg)}}
`;

/** True for the top-level page of a phone's browser: not the installed app, a tablet, a desktop, or the framed app itself. */
export function shouldFrame(win: Window): boolean {
  const native = (win as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
  return win.top === win
    && !native
    && win.matchMedia('(pointer: coarse) and (hover: none)').matches
    && Math.min(win.screen.width, win.screen.height) <= 500;
}

/** Keeps the address bar and tab title on the page the framed app is showing, so reload and share keep the route. */
function mirrorAddress(inner: Window): void {
  const sync = () => {
    window.history.replaceState(window.history.state, '', inner.location.href);
    document.title = inner.document.title;
  };
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = inner.history[name].bind(inner.history);
    inner.history[name] = (...args) => { original(...args); sync(); };
  }
  inner.addEventListener('popstate', sync);
  inner.addEventListener('hashchange', sync);
  sync();
}

/** Chromium picks the scroller for a swipe by screen directions, so in the turned frame a vertical scroller that hides its sideways overflow never moves. */
function openScrollers(inner: Window, target: EventTarget | null): void {
  for (let node = target as HTMLElement | null; node?.style; node = node.parentElement) {
    const { overflowX, overflowY } = inner.getComputedStyle(node);
    if (/auto|scroll/.test(overflowY) && overflowX === 'hidden') node.style.overflowX = 'auto';
  }
}

/** Replaces the page with the framed app. `fallback` starts the app in this page if the frame is refused (a framing header). */
export function mountUprightFrame(href: string, fallback: () => void): void {
  const style = document.createElement('style');
  style.textContent = FRAME_CSS;
  const frame = document.createElement('iframe');
  frame.title = 'Racehorse Dominoes';
  frame.allow = 'autoplay; clipboard-write; web-share; fullscreen';
  const page = Array.from(document.body.childNodes);
  // Browsers read `touch-action` in screen directions, not the turned frame's, so the app is told when it is turned (tileDrag.css).
  const portrait = window.matchMedia?.('(orientation: portrait)');
  const markTurned = () => frame.contentDocument?.documentElement.classList.toggle('rh-turned', Boolean(portrait?.matches));
  portrait?.addEventListener('change', markTurned);
  frame.addEventListener('load', () => {
    const inner = frame.contentDocument;
    if (inner?.getElementById('root') && frame.contentWindow) {
      mirrorAddress(frame.contentWindow);
      markTurned();
      const onTouch = (event: Event) => { if (portrait?.matches) openScrollers(frame.contentWindow!, event.target); };
      inner.addEventListener('touchstart', onTouch, { capture: true, passive: true });
      return;
    }
    frame.remove();
    style.remove();
    document.body.append(...page);
    fallback();
  });
  frame.src = href;
  document.head.append(style);
  document.body.replaceChildren(frame);
}
