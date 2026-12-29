/**
 * E2E-only harness. Vite serves it from e2e/harness; it is not part of the app build. It mounts the real Play vs Fritz end-of-hand modal with
 * a fixture hand. Options: ?winner=you|bot|tie, &you=N &opp=N (tiles left on each side), &blocked=1, &points=N, &name=<opponent label>,
 * &state=auto|guided|slow|failed (the footer: counting down, the guided Next Hand button, a slow deal, a failed one).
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
import '../../src/styles/touch-slop.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BotHandOverModal } from '../../src/bot/BotHandOverModal';
import { buildBotHandOverReveals, sumHandPips } from '../../src/components/handOver/handOverCopy';
import type { BotHandReveal } from '../../src/bot/botMatchScreenTypes';
import type { HandLearningSummary } from '../../src/learning/handSummary';
import type { Tile } from '../../src/types';

const q = new URLSearchParams(location.search);
const num = (key: string, fallback: number) => Number(q.get(key) ?? fallback);
const all: Tile[] = [];
for (let high = 6; high >= 0; high -= 1) for (let low = high; low >= 0; low -= 1) all.push({ low, high });
const you = all.slice(0, num('you', 0));
const opp = all.slice(-num('opp', 0) || all.length);
const blocked = q.get('blocked') === '1';
const winner = q.get('winner') === 'tie' ? null : ((q.get('winner') ?? 'you') as 'you' | 'bot');
const label = q.get('name') ?? 'Fritz';
const state = q.get('state') ?? 'auto';
const loser = winner === 'you' ? opp : you;
const handReveal = {
  winner,
  reason: blocked ? 'blocked' : 'domino',
  pointsAwarded: num('points', Math.round(sumHandPips(loser) / 5)),
  yourRemainingTiles: you,
  botRemainingTiles: opp,
  loserPips: sumHandPips(loser),
} as unknown as BotHandReveal;
const handSummary = {
  moveAccuracy: 0.8, bestMovesPlayed: 3, excellentMovesPlayed: 1, goodMovesPlayed: 1, dubiousMovesPlayed: 0, blundersPlayed: 0, totalMoves: 5,
  keyLesson: 'Keep your open count low when Fritz is short on tiles.', encouragement: 'Good hand.',
} as unknown as HandLearningSummary;
const noop = () => undefined;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BotHandOverModal
      handReveal={handReveal}
      gameOver={false}
      handRevealProgress={0.4}
      handAdvanceError={state === 'failed' ? 'This Daily Fritz run fell out of sync with the server (played in another tab, or a connection drop). Reload to continue with your saved progress.' : null}
      showManualHandAdvance={state === 'slow'}
      ghostResultError={null}
      isGuidedMode={state === 'guided'}
      isGuidedV2Mode={false}
      isDailyFritzMode={q.get('daily') === '1'}
      opponentLabel={label}
      tileReveals={buildBotHandOverReveals(handReveal, label)}
      coach={{ handSummary }}
      autoAdvanceMs={0}
      onAdvanceHand={noop}
      onRetryGhost={noop}
      onRetryHandAdvance={noop}
      handNumber={1}
    />
  </StrictMode>,
);
