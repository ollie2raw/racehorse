/**
 * E2E-only harness (served by Vite from e2e/harness, not part of the app build). Mounts the real private-lobby screen in the "room"
 * phase with two seated players and no socket, so the matchup cards and the footer button can be measured without a server.
 * Options: ?seat=guest (default: you are the joining guest, so the footer says "Waiting for host…") | seat=host (you are the host),
 * &names=same (both players are called "Guest", as in the audit capture) | &you=<name> (your own seat's username, to test long names) | &players=1 (only the host is seated: the footer says "Waiting for opponent", as a host who just created the room sees it).
 * Tapping Leave Room increments window.__leaveTaps (no socket to leave).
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
import '../../src/styles/home-hub.css';
import '../../src/styles/racehorse-background.css';
import '../../src/styles/rh-image-surface.css';
import '../../src/styles/native-landscape.css';
import '../../src/App.css';
import '../../src/styles/room-lobby.css';
import '../../src/styles/responsive.css';
import '../../src/styles/touch-slop.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../src/auth/useAuth';
import PrivateMatchLobbyScreen from '../../src/multiplayer/PrivateMatchLobbyScreen';

const q = new URLSearchParams(location.search);
const seat = q.get('seat') === 'host' ? 'host' : 'guest';
const same = q.get('names') === 'same';
const you = q.get('you');
const hostAlone = q.get('players') === '1';
const seated = [
  { id: 'host-seat', username: you && seat === 'host' ? you : same ? 'Guest' : 'Guest 4242', userId: 'u-host' },
  { id: 'guest-seat', username: you && seat === 'guest' ? you : same ? 'Guest' : 'Guest 4343', userId: 'u-guest' },
];
const players = hostAlone ? seated.slice(0, 1) : seated;
const noop = () => undefined;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MemoryRouter>
      <AuthProvider>
        {/* The shell the app wraps every hub screen in (presentation/AppPresentation.tsx): the native-landscape rules key off it. */}
        <div className="app rh-presentation rh-presentation--hub">
          <div className="rh-presentation-content" data-scroll-policy="bounded-page">
        <PrivateMatchLobbyScreen
          phase="room"
          onBackHome={noop}
          isConnecting={false}
          serverWaking={false}
          serverUrl=""
          onConnect={noop}
          roomCode="8Q2G4"
          onRoomCodeChange={noop}
          onCreateRoom={noop}
          onJoinRoom={noop}
          pendingLobbyAction={null}
          joinedRoom="8Q2G4"
          players={players}
          you={seat === 'host' ? 'host-seat' : 'guest-seat'}
          isRoomHost={seat === 'host'}
          onLeaveRoom={() => { const w = window as unknown as { __leaveTaps?: number }; w.__leaveTaps = (w.__leaveTaps ?? 0) + 1; }}
          onStartGame={noop}
          pendingStart={false}
          onCopyInviteLink={noop}
          roomRecoveryState="idle"
          roomRecoveryMessage=""
          onRetryRoomRecovery={noop}
          myUsername={seated[seat === 'host' ? 0 : 1].username}
          myRating={null}
        />
          </div>
        </div>
      </AuthProvider>
    </MemoryRouter>
  </StrictMode>,
);
