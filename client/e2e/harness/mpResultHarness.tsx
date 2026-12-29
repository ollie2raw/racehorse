/**
 * E2E-only harness. Vite serves it from e2e/harness; it is not part of the app build. It mounts the real multiplayer
 * game-over modal (GameOverOverlay) with a fixture result so its layout can be measured at phone and desktop sizes
 * without playing a match. Options: ?series=2-1 (the running record against this opponent, wins-losses), &lost=1 (a defeat),
 * &requested=1 (you asked for a rematch and are waiting), &left=1 (the opponent has left the room), &rating=pending, &analyze=0 (no Analyze Game
 * action; it is on by default because the real modal offers it whenever the game can be reviewed).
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
import { GameOverOverlay } from '../../src/match/LiveMatchScreen';

const q = new URLSearchParams(location.search);
const [w, l] = (q.get('series') ?? '').split('-').map(Number);
const series = Number.isFinite(w) && Number.isFinite(l) ? { wins: w, losses: l, games: w + l } : undefined;
const me = { id: 'p1', username: 'oliver', userId: 'u1' };
const them = { id: 'p2', username: 'rival_one', userId: 'u2' };
const state = {
  gameOver: true,
  winnerId: q.get('lost') === '1' ? 'p2' : 'p1',
  playerIds: ['p1', 'p2'],
  players: { p1: { score: q.get('lost') === '1' ? 47 : 100 }, p2: { score: q.get('lost') === '1' ? 100 : 62 } },
} as never;
const requested = q.get('requested') === '1';
const left = q.get('left') === '1';
const noop = () => undefined;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GameOverOverlay
      state={state}
      myId="p1"
      canUseRematch
      rematchRequested={requested}
      rematchWaitingText={requested ? 'Waiting for opponent... Ready: You' : undefined}
      series={series}
      opponentName="@rival_one"
      extraActionLabel={q.get('analyze') === '0' ? undefined : 'Analyze Game'}
      onExtraAction={noop}
      onRematch={noop}
      onPostGame={noop}
      players={left ? [me] : [me, them]}
      ratingSummary={q.get('rating') === 'pending' ? { pending: true, delta: null, newRating: null } : { pending: false, delta: 11, newRating: 1243 }}
    />
  </StrictMode>,
);
