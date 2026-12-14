/**
 * E2E-only harness. Mounts the REAL BotGameOverModal in its Guided Match victory configuration with the real standard final
 * debrief, so the three controls (Finish Lesson, Play a real game vs Fritz, Close) can be measured without playing a match.
 * Handlers record into window.__guidedVictory = { finish, realGame, close } call counts.
 */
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
import '../../src/styles/rh-soon-pill.css';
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
import { BotGameOverModal } from '../../src/bot/BotGameOverModal';
import { STANDARD_GUIDED_MATCH_FINAL_DEBRIEF } from '../../src/learn/guidedMatch/guidedMatchFinalDebrief';

type Calls = { finish: number; realGame: number; close: number };
const calls: Calls = { finish: 0, realGame: 0, close: 0 };
(window as unknown as { __guidedVictory: Calls }).__guidedVictory = calls;
const noop = () => undefined;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BotGameOverModal
      showPostGameOverlays
      isPlayVsFritzGameOver={false}
      isDailyFritzMode={false}
      onDailyFritzGameComplete={null}
      opponentLabel="Fritz"
      isGuidedMatchVictoryResult
      winnerId="you"
      dealSize={7}
      youScore={67}
      botScore={23}
      isGhostMode={false}
      ghostSubLabel={null}
      guidedMatchFinalDebrief={STANDARD_GUIDED_MATCH_FINAL_DEBRIEF}
      enableGuidedMatchCandidateCapture={false}
      isJourneyTrial={false}
      guidedMatchCaptureStatus={{ enabled: false, eventCount: 0, candidateStatus: 'off', lastEventId: null }}
      guidedMatchCandidateSaveStatus={null}
      ghostResultLoading={false}
      ghostResultError={null}
      dailyFritzRank={null}
      dailyFritzLeaderboard={[]}
      ghostRatingDeltaLabel={null}
      ghostResultMessage=""
      canSaveGuidedMatchCandidate={false}
      isGuidedMode
      ghostResult={null}
      onExitMatch={noop}
      onGoHome={noop}
      onReturnToFritzSetup={noop}
      onStartFreshMatch={noop}
      onReturnToLearn={() => { calls.finish += 1; }}
      onStartFirstRegularGame={() => { calls.realGame += 1; }}
      onCopyGuidedMatchCandidate={noop}
      onSaveGuidedMatchCandidate={noop}
      onRetryDailyFritzCompletion={noop}
      onNavigate={null}
    />
  </StrictMode>,
);
