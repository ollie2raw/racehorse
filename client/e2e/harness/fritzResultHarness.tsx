/**
 * E2E-only harness. Vite serves it from e2e/harness; it is not part of the app build. It mounts the real Play vs Fritz
 * result card with fixture review states so it can be measured at phone and desktop sizes without playing a match.
 * Views: ?view=preparing|queued|running|stalled|setup|ready|unavailable|off|plain  (&rating=1 adds a confirmed rating line, &lost=1 a defeat,
 * &series=2-1 the running record against Fritz: wins-losses, &first=1 the first-regular-result variant, &costliest=1 the costliest-decision row; &invite=1 the guest-funnel practice invitation (savePrompt); "See it" records the move number in window.__costliestOpened).
 */
import '../../src/styles/layers.css';
import '../../src/styles/fonts.css';
import '../../src/styles/tokens.css';
import '../../src/styles/rh-mobile-chrome.css';
import '../../src/styles/buttons.css';
import '../../src/styles/toast.css';
import '../../src/styles/lobby.css';
import '../../src/styles/screen-loader.css';
import '../../src/index.css';
import '../../src/premium-theme.css';
import '../../src/styles/walnut-live.css';
import '../../src/styles/rh-glow-underline.css';
import '../../src/styles/game-interactions.css';
import '../../src/styles/match-hud-polish.css';
import '../../src/styles/match-board-architecture.css';
import '../../src/styles/match-gameplay.css';
import '../../src/styles/match-in-game.css';
import '../../src/styles/home-hub.css';
import '../../src/styles/match-standard-live-board.css';
import '../../src/match/gameLayoutLayers.css';
import '../../src/styles/racehorse-background.css';
import '../../src/styles/rh-image-surface.css';
import '../../src/styles/board/index.css';
import '../../src/styles/native-landscape.css';
import '../../src/App.css';
import '../../src/match/match-live.css';
import '../../src/styles/room-lobby.css';
import '../../src/styles/rotate-overlay.css';
import '../../src/styles/match-hud-corner-pills.css';
import '../../src/styles/large-mode.css';
import '../../src/styles/table-theme-toggle.css';
import '../../src/styles/weekly-awards.css';
import '../../src/styles/responsive.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PlayVsFritzResultOverlay } from '../../src/bot/PlayVsFritzResultOverlay';
import type { PostGameReviewView } from '../../src/bot/postGameReviewView';
import { SETUP_NOTE, SWITCHED_OFF_NOTE } from '../../src/training/pivotalReview/PostGameReviewPrompt';
import { GUEST_FUNNEL_COPY } from '../../src/guestFunnel/guestFunnelCopy';

const q = new URLSearchParams(location.search);
const view = q.get('view') ?? 'ready';
const lost = q.get('lost') === '1';
const [seriesWins, seriesLosses] = (q.get('series') ?? '').split('-').map(Number);
const series = Number.isFinite(seriesWins) && Number.isFinite(seriesLosses)
  ? { wins: seriesWins, losses: seriesLosses, games: seriesWins + seriesLosses }
  : undefined;

const base: PostGameReviewView = {
  status: 'ready',
  canOpen: true,
  statusText: 'Analysis complete',
  accuracyText: '87.2%',
  gradeText: 'B',
  progress: null,
  note: null,
  costliest: null,
  canRetry: false,
  retryLabel: 'Try again',
  retrying: false,
};

const REVIEWS: Record<string, PostGameReviewView | null> = {
  preparing: { ...base, status: 'preparing', canOpen: false, statusText: 'Preparing your review…', accuracyText: null, gradeText: null },
  running: { ...base, status: 'running', statusText: 'Analyzing 12 of 50 moves', accuracyText: null, gradeText: null, progress: { done: 12, total: 50 } },
  ready: base,
  unavailable: {
    ...base,
    status: 'unavailable',
    statusText: 'Analysis could not finish',
    accuracyText: null,
    gradeText: null,
    note: "We couldn't finish analyzing this game. You can run the analysis again.",
    canRetry: true,
    retryLabel: 'Analyze again',
  },
  queued: { ...base, status: 'queued', statusText: 'Queued: waiting for the analysis to start', accuracyText: null, gradeText: null },
  stalled: {
    ...base,
    status: 'stalled',
    statusText: 'Analysis is taking longer than expected',
    accuracyText: null,
    gradeText: null,
    progress: { done: 0, total: 50 },
    note: 'This is taking longer than expected. You can keep waiting or try again.',
    canRetry: true,
    retryLabel: 'Try again',
  },
  plain: null,
};
REVIEWS.setup = { ...REVIEWS.stalled!, statusText: 'Analysis cannot start right now', note: SETUP_NOTE };
REVIEWS.off = { ...REVIEWS.unavailable!, statusText: 'Move-by-move analysis is off right now', note: SWITCHED_OFF_NOTE, canRetry: false };

const noop = () => undefined;

if (q.get('costliest') === '1' && REVIEWS[view]?.status === 'ready') {
  const withRow: PostGameReviewView = {
    ...REVIEWS[view]!,
    costliest: { label: 'Costliest decision: hand 2, move 5, about 7 points', onOpen: () => { (window as unknown as { __costliestOpened?: number }).__costliestOpened = 17; } },
  };
  REVIEWS[view] = withRow;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PlayVsFritzResultOverlay
      won={!lost}
      opponentLabel="Fritz"
      youScore={lost ? 47 : 67}
      botScore={lost ? 66 : 23}
      ratingSlot={q.get('rating') === '1' ? 'Rating +12 · 2256' : undefined}
      ratingChange={q.get('rating') === '1' ? { rating: 2256, delta: 12 } : undefined}
      review={REVIEWS[view] ?? null}
      series={series}
      firstResult={q.get('first') === '1'}
      savePrompt={q.get('invite') === '1' ? { text: GUEST_FUNNEL_COPY.inviteText, actionLabel: GUEST_FUNNEL_COPY.inviteAction, onAction: noop } : undefined}
      onReviewGame={noop}
      onRetryReview={noop}
      onRematch={noop}
      onChangeSetup={noop}
      onHome={noop}
      showHome
    />
  </StrictMode>,
);
