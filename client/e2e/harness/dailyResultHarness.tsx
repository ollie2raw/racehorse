/**
 * E2E-only harness (not part of the app build). Mounts the real Daily Fritz final result card with a fixture set and the real
 * useShareFeedback/shareOrCopy path, so the Share Result button can be measured and exercised at phone, landscape and desktop sizes without
 * playing a three-game set. ?set=win|skunk|loss|warmup. The page may stub navigator.share / navigator.clipboard before load.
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
import { StrictMode, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { DailyFritzFinalResultOverlay } from '../../src/dailyFritz/DailyFritzFinalResultOverlay';
import { SHARE_FIXTURES } from '../../src/dailyFritz/shareCard.wordings.fixtures';
import { buildShareText } from '../../src/dailyFritz/shareCard';
import { useShareFeedback } from '../../src/lib/shareOrCopy';

const which = (new URLSearchParams(location.search).get('set') ?? 'win') as keyof typeof SHARE_FIXTURES;
const overlay = SHARE_FIXTURES[which];

function Harness() {
  const { status, share } = useShareFeedback();
  // Same shape as handleShareResult in useDailyFritzRuntime: the previewed payload when given, else the card's own text.
  const onShare = useCallback((payload?: { text: string }) => { void share({ title: 'Daily Fritz', text: payload?.text || buildShareText(overlay) }); }, [share]);
  return <DailyFritzFinalResultOverlay overlay={overlay} shareDone={status === 'copied'} shareShared={status === 'shared'} shareFailed={status === 'failed'} onShare={onShare} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Harness /></StrictMode>);
