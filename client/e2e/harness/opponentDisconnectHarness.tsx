/**
 * E2E-only harness (not part of the app build). Renders the real OpponentDisconnectBanner under a stand-in HUD rail.
 * Assumption: the real rail is --match-hud-min-height tall (82px portrait, 74px at max-width 900 landscape, 44px at max-height 480 landscape),
 * and the banner reads that variable from the match screen, so the stand-in sets the same variable and an equally tall rail plus a bottom "hand" strip.
 * Query: ?msg=waiting|timeout|stall|tournament (&long=1 appends extra text) (&safe=N simulates a top safe-area inset of N px via the banner's env() fallback is not possible, so it pads the rail).
 */
import '../../src/styles/tokens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { OpponentDisconnectBanner } from '../../src/match/OpponentDisconnectBanner';

const COPY: Record<string, string> = {
  waiting: 'Opponent disconnected. Waiting up to 30s for them to return.',
  timeout: "Opponent didn't return in time. Their turn was played for them.",
  tournament: 'Opponent disconnected. The match continues on the turn clock.',
  stall: 'Connection to the server is unstable. Retrying…',
};

const q = new URLSearchParams(location.search);
let message = COPY[q.get('msg') ?? 'waiting'] ?? COPY.waiting;
if (q.get('long') === '1') message += ' Please keep this screen open while we wait for them to reconnect to the match.';

const tall = window.matchMedia('(max-height: 480px) and (orientation: landscape)').matches;
const railHeight = tall ? 44 : window.matchMedia('(max-width: 900px) and (orientation: landscape)').matches ? 74 : 82;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div
      data-testid="screen"
      style={{ '--match-hud-min-height': `${railHeight}px`, position: 'fixed', inset: 0, fontFamily: 'var(--font-body)' } as React.CSSProperties}
    >
      <div data-testid="rail" style={{ height: railHeight, background: 'var(--bg-obsidian)' }} />
      <div data-testid="hand" style={{ position: 'fixed', left: 0, right: 0, bottom: 0, height: tall ? 72 : 120, background: 'var(--bg-obsidian)' }} />
      <OpponentDisconnectBanner message={message} />
    </div>
  </StrictMode>,
);
