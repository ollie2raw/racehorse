import { Suspense } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { User } from '@supabase/supabase-js';
import { ScreenLoader } from '../ui/ScreenLoader';
import type { BoardHandle } from '../components';
import type { GameState, Move, PlacementPosition, Tile } from '../types';
import type { MoveEntry } from '../game/moveLogger';
import type { PreGameDrawState } from '../match/preGameDraw/preGameDrawLogic';
import type { MatchFoundPayload } from '../matchmaking/types';
import type { PracticeTier } from '../matchmaking/QuickMatchFritzOffer';
import type { TournamentMatchContext } from '../match/session/useTournamentMatchSession';
import type { MultiplayerControllerConnectionBundle } from './runtime/connectionRuntime';
import type { MultiplayerControllerLobbySnapshot } from './runtime/roomRuntime';
import { useMultiplayerLobbyActionsContext } from './useMultiplayerLobbyController';
import { Button } from '../components/primitives';
import { GameOverlayPortal } from '../components/GameOverlayPortal';
import '../components/leaveGameModal.css';
import { publicPlayerName } from '../identity/publicPlayerName';
import { retryableLazy } from '../routes/retryableLazy';

const MatchmakingScreen = retryableLazy(() => import('../matchmaking/MatchmakingScreen'));
const PrivateMatchLobbyScreen = retryableLazy(() => import('./PrivateMatchLobbyScreen'));
const LiveMatchScreen = retryableLazy(() =>
  import('../match/LiveMatchScreen').then((module) => ({ default: module.LiveMatchScreen })),
);
const MatchFoundOverlay = retryableLazy(() =>
  import('../matchmaking/MatchFoundOverlay').then((module) => ({ default: module.MatchFoundOverlay })),
);

type HandEndedPayload = {
  handNumber: number;
  opponentRemainingTiles: Tile[];
  yourRemainingTiles: Tile[];
  pointsAwarded: {
    you: number;
    opponent: number;
  };
  whoWentOut?: string | null;
  winnerId?: string | null;
  handWinnerId?: string | null;
};

export type AbandonedMatchNotice = {
  context: 'tournament' | 'multiplayer';
  title: string;
  detail: string;
  tournamentId?: string | null;
};

export type MultiplayerAuthView = {
  authUser: User | null;
  /** The saved session is still being restored: no user yet does not mean signed out. */
  authLoading?: boolean;
  authProfile: {
    username?: string | null;
    glicko_rating?: number | null;
  } | null;
  onOpenAuth: () => void;
  onOpenAuthModal: () => void;
  onSignOut: () => void;
};

export type MultiplayerMatchmakingView = {
  /** Starts the unrated Fritz practice game from Quick Match; undefined when the feature flag is off. */
  onStartFritzPractice?: (tier: PracticeTier) => void;
  overlayPayload: MatchFoundPayload | null;
  setOverlayPayload: Dispatch<SetStateAction<MatchFoundPayload | null>>;
  handleMatchmakingAutoJoin: (payload: MatchFoundPayload) => void;
};

export type MultiplayerLiveMatchView = {
  state: GameState | null;
  opponentId: string | null;
  opponentName: string;
  myName: string;
  myScore: number;
  opponentScore: number;
  opponentTileCount: number;
  isMyTurn: boolean;
  isHandActive: boolean;
  hudScorePulse: Record<string, boolean>;
  hudRightLabel: string;
  hudRightScore: number;
  hudRightScorePulse: boolean;
  opponentPillRef: RefObject<HTMLButtonElement | null>;
  boneyardRef: RefObject<HTMLDivElement | null>;
  boneyardCount: number;
  openEndsSum: number;
  boardRef: RefObject<BoardHandle | null>;
  handAreaRef: RefObject<HTMLDivElement | null>;
  trayCenterRef: RefObject<HTMLDivElement | null>;
  confettiCanvasRef: RefObject<HTMLCanvasElement | null>;
  boardForDisplay: GameState['board'] | null;
  boardLegalMoves: Move[];
  boardSelectedTile: Tile | null;
  lastPlayedTile: Tile | null;
  boardShowOpenEndGlow: boolean;
  multiplayerMoveLog: readonly MoveEntry[];
  historyScrubberEnabled: boolean;
  play: (position: PlacementPosition) => void;
  myHand: Tile[];
  handSelectedTile: Tile | null;
  handleTileTap: (tile: Tile) => void;
  legalMoves: Move[];
  handTileSize: number;
  handCompactStacked: boolean;
  drawPulseIndex: number | null;
  scoreToast: { message: string; tone: 'you' | 'opp'; visible: boolean } | null;
  scoreTrackOpen: boolean;
  setScoreTrackOpen: Dispatch<SetStateAction<boolean>>;
  isMuted: boolean;
  setIsMuted: Dispatch<SetStateAction<boolean>>;
  isFullscreen: boolean;
  toggleFullscreen: () => void;
  opponentDisconnected: boolean;
  opponentDisconnectMessage: string;
  handReveal: HandEndedPayload | null;
  handRevealAutoProgress: number;
  flyingTiles: { x: number; y: number; toX: number; toY: number; id: number }[];
  preGameDraw: PreGameDrawState | null;
  onPregameTileTap: (tileId: string) => void;
};

export type MultiplayerPostGameView = {
  canUseRematch: boolean;
  rematchRequested: boolean;
  rematchWaitingText: string | undefined;
  requestRematch: () => void;
  handlePostGame: () => void;
  multiplayerRatingSummary: {
    pending: boolean;
    delta: number | null;
    newRating: number | null;
  } | null;
  openMultiplayerAnalyzer: () => void;
};

export type MultiplayerAbandonedMatchView = {
  showLeaveConfirm: boolean;
  setShowLeaveConfirm: Dispatch<SetStateAction<boolean>>;
  abandonCurrentMatch: () => Promise<void>;
  abandonedMatchNotice: AbandonedMatchNotice | null;
  setAbandonedMatchNotice: Dispatch<SetStateAction<AbandonedMatchNotice | null>>;
};

export type MultiplayerTournamentPassthroughView = {
  tournamentMatch: TournamentMatchContext | null;
  consumedTournamentGameOverMatchIds: ReadonlySet<string>;
  tournamentMyLabel: string;
  tournamentOpponentLabel: string | null;
  navigateAfterTournamentMatch: (nextView: 'hub' | 'bracket' | 'result' | 'history') => void;
  currentTournamentContext: TournamentMatchContext | null;
  setActiveTournamentId: Dispatch<SetStateAction<string | null>>;
  setTournamentSubView: Dispatch<SetStateAction<'hub' | 'bracket' | 'result' | 'history'>>;
};

export type MultiplayerModeViewProps = {
  authView: MultiplayerAuthView;
  matchmakingView: MultiplayerMatchmakingView;
  lobbyView: MultiplayerControllerLobbySnapshot;
  liveMatchView: MultiplayerLiveMatchView;
  postGameView: MultiplayerPostGameView;
  abandonedMatchView: MultiplayerAbandonedMatchView;
  tournamentPassthroughView: MultiplayerTournamentPassthroughView;
};

export type MultiplayerModeControllerProps = {
  connection: MultiplayerControllerConnectionBundle;
  mpSubView: 'quick' | 'private';
  startGame: () => void;
  view: MultiplayerModeViewProps;
};

export default function MultiplayerModeController({
  connection,
  mpSubView,
  startGame,
  view,
}: MultiplayerModeControllerProps) {
  const {
    createRoom,
    joinRoom,
    leavePrivateLobbyRoom,
    copyInviteLink,
    copyRoomCodeToClipboard,
    roomActionsUi,
    roomReactions,
    sendRoomEmote,
    sendFriendChallenge,
  } = useMultiplayerLobbyActionsContext();
  const { setMpSubView, setRoomCode } = roomActionsUi;

  const { authView, matchmakingView, lobbyView, liveMatchView, postGameView, abandonedMatchView, tournamentPassthroughView } =
    view;

  const {
    connectionState,
    config,
    connect,
    retryRoomRecovery,
    isRecoveringConnection,
    serverWaking,
    roomRecoveryMessage,
    setAppMode,
  } = connection;
  const { socket, isConnected, isConnecting, roomRecoveryState, roomCode } = connectionState;
  const { serverUrl } = config;

  const { authUser, authLoading, authProfile, onOpenAuth, onOpenAuthModal, onSignOut } = authView;

  const { overlayPayload, setOverlayPayload, handleMatchmakingAutoJoin, onStartFritzPractice } = matchmakingView;

  const {
    joinedRoom,
    you,
    players,
    isRoomHost,
    pendingUiAction,
    privateLobbyHostWinStreak,
    outboundChallenge,
    lobbyError,
  } = lobbyView;

  const {
    state,
    opponentId,
    opponentName,
    myName,
    myScore,
    opponentScore,
    opponentTileCount,
    isMyTurn,
    isHandActive,
    hudScorePulse,
    hudRightLabel,
    hudRightScore,
    hudRightScorePulse,
    opponentPillRef,
    boneyardRef,
    boneyardCount,
    openEndsSum,
    boardRef,
    handAreaRef,
    trayCenterRef,
    confettiCanvasRef,
    boardForDisplay,
    boardLegalMoves,
    boardSelectedTile,
    lastPlayedTile,
    boardShowOpenEndGlow,
    multiplayerMoveLog,
    historyScrubberEnabled,
    play,
    myHand,
    handSelectedTile,
    handleTileTap,
    legalMoves,
    handTileSize,
    handCompactStacked,
    drawPulseIndex,
    scoreToast,
    scoreTrackOpen,
    setScoreTrackOpen,
    isMuted,
    setIsMuted,
    isFullscreen,
    toggleFullscreen,
    opponentDisconnected,
    opponentDisconnectMessage,
    handReveal,
    handRevealAutoProgress,
    flyingTiles,
    preGameDraw,
    onPregameTileTap,
  } = liveMatchView;

  const {
    canUseRematch,
    rematchRequested,
    rematchWaitingText,
    requestRematch,
    handlePostGame,
    multiplayerRatingSummary,
    openMultiplayerAnalyzer,
  } = postGameView;

  const {
    showLeaveConfirm,
    setShowLeaveConfirm,
    abandonCurrentMatch,
    abandonedMatchNotice,
    setAbandonedMatchNotice,
  } = abandonedMatchView;

  const {
    tournamentMatch,
    consumedTournamentGameOverMatchIds,
    tournamentMyLabel,
    tournamentOpponentLabel,
    navigateAfterTournamentMatch,
    currentTournamentContext,
  } = tournamentPassthroughView;

  return (
    <>
      {(!isConnected && !isRecoveringConnection) ||
      (isConnected && !joinedRoom) ||
      (isConnected && joinedRoom && !state) ? (
        mpSubView === 'quick' && !joinedRoom ? (
          <Suspense fallback={<ScreenLoader label="Loading Quick Match…" />}>
            <MatchmakingScreen
              socket={socket}
              isConnected={isConnected}
              isConnecting={isConnecting}
              serverUrl={serverUrl}
              onRetryConnect={connect}
              authLoading={authLoading}
              identity={
                authUser?.id
                  ? {
                      userId: authUser.id,
                      username: publicPlayerName(authProfile?.username),
                    }
                  : null
              }
              myRating={
                authProfile?.glicko_rating != null
                  ? Math.round(Number(authProfile.glicko_rating))
                  : null
              }
              myWinStreak={privateLobbyHostWinStreak}
              onNavigate={setAppMode}
              onStartFritzPractice={onStartFritzPractice}
              onOpenAuth={onOpenAuth}
              onSignOut={onSignOut}
              onBackHome={() => setAppMode('home')}
              onOpenPrivateMatch={() => setMpSubView('private')}
              onAutoJoinRoom={handleMatchmakingAutoJoin}
            />
          </Suspense>
        ) : mpSubView === 'quick' && joinedRoom && !state ? (
          <div
            className="mp-quick-starting"
            style={{
              flex: '1 1 0',
              minHeight: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-secondary, rgba(255,255,255,0.72))',
              fontSize: '1.05rem',
              letterSpacing: '0.04em',
            }}
          >
            Starting match…
          </div>
        ) : (
          <Suspense fallback={<ScreenLoader label="Loading Private Match…" />}>
            <PrivateMatchLobbyScreen
              phase={
                !isConnected && !isRecoveringConnection
                  ? 'disconnected'
                  : isConnected && !joinedRoom
                    ? 'lobby'
                    : 'room'
              }
              onNavigate={setAppMode}
              onOpenAuth={onOpenAuthModal}
              onSignOut={onSignOut}
              onBackHome={() => {
                if (joinedRoom) {
                  leavePrivateLobbyRoom();
                }
                setMpSubView('quick');
                setAppMode('home');
              }}
              isConnecting={isConnecting}
              serverWaking={serverWaking}
              serverUrl={serverUrl}
              onConnect={connect}
              roomCode={roomCode}
              onRoomCodeChange={setRoomCode}
              onCreateRoom={createRoom}
              onJoinRoom={joinRoom}
              pendingLobbyAction={
                pendingUiAction === 'create' || pendingUiAction === 'join' ? pendingUiAction : null
              }
              joinedRoom={joinedRoom ?? ''}
              players={players}
              you={you}
              isRoomHost={isRoomHost}
              onLeaveRoom={leavePrivateLobbyRoom}
              onStartGame={startGame}
              pendingStart={pendingUiAction === 'start'}
              onCopyInviteLink={copyInviteLink}
              onCopyRoomCode={copyRoomCodeToClipboard}
              myRating={
                authProfile?.glicko_rating != null ? Math.round(Number(authProfile.glicko_rating)) : null
              }
              myUsername={authProfile?.username ?? null}
              roomChatFeed={roomReactions}
              winTarget={60}
              isRatedEligible={Boolean(authUser?.id)}
              roomRecoveryState={roomRecoveryState}
              roomRecoveryMessage={roomRecoveryMessage}
              onRetryRoomRecovery={retryRoomRecovery}
              hostWinStreak={privateLobbyHostWinStreak}
              onOpenQuickMatch={() => setMpSubView('quick')}
              socket={socket}
              pendingChallenge={
                outboundChallenge && players.length < 2
                  ? {
                      friendUsername: outboundChallenge.friendUsername,
                      matchSummary: outboundChallenge.matchSummary,
                      expiresAt: outboundChallenge.expiresAt,
                    }
                  : null
              }
              lobbyError={lobbyError}
              sendFriendChallenge={sendFriendChallenge}
            />
          </Suspense>
        )
      ) : null}

      {(isConnected || isRecoveringConnection) && joinedRoom && state ? (
        <Suspense fallback={<ScreenLoader label="Loading Match…" />}>
          <LiveMatchScreen
            shell={{
              visible: Boolean((isConnected || isRecoveringConnection) && joinedRoom && state),
              state,
              flyingTiles,
              scoreToast,
            }}
            identity={{
              you,
              opponentId,
              opponentName,
              myName,
              players,
            }}
            hud={{
              myScore,
              opponentScore,
              opponentTileCount,
              isMyTurn,
              isHandActive,
              hudScorePulse,
              hudRightLabel,
              hudRightScore,
              hudRightScorePulse,
              boneyardCount,
              openEndsSum,
              winTarget: state?.config?.winningScore ?? 60,
            }}
            board={{
              opponentPillRef,
              boneyardRef,
              boardRef,
              handAreaRef,
              trayCenterRef,
              confettiCanvasRef,
              boardForDisplay,
              boardLegalMoves,
              boardSelectedTile,
              lastPlayedTile,
              boardShowOpenEndGlow,
              onPositionClick: play,
              moveLog: multiplayerMoveLog,
              historyScrubberEnabled,
            }}
            hand={{
              myHand,
              handSelectedTile,
              onHandTileSelect: handleTileTap,
              legalMoves,
              handTileSize,
              handCompactStacked,
              drawPulseIndex,
            }}
            chrome={{
              scoreTrackOpen,
              onScoreTrackOpenChange: setScoreTrackOpen,
              roomReactions,
              onSendRoomEmote: sendRoomEmote,
              isMuted,
              onToggleMute: () => setIsMuted((prev) => !prev),
              isFullscreen,
              onToggleFullscreen: toggleFullscreen,
            }}
            connection={{
              opponentDisconnected,
              opponentDisconnectMessage,
              roomRecoveryState,
              roomRecoveryMessage,
              onRetryRoomRecovery: retryRoomRecovery,
            }}
            tournament={{
              tournamentMatch,
              consumedTournamentGameOverMatchIds,
              tournamentMyLabel,
              tournamentOpponentLabel,
              onTournamentViewBracket: () => navigateAfterTournamentMatch('bracket'),
              onTournamentViewFinalResult: () => navigateAfterTournamentMatch('result'),
              onTournamentReturnToHub: () => navigateAfterTournamentMatch('hub'),
            }}
            postGame={{
              canUseRematch,
              rematchRequested,
              rematchWaitingText,
              onRematch: requestRematch,
              onPostGame: handlePostGame,
              multiplayerRatingSummary,
              onOpenMultiplayerAnalyzer: openMultiplayerAnalyzer,
              handReveal,
              handRevealAutoProgress,
            }}
            leave={{
              showLeaveConfirm,
              onRequestLeaveConfirm: () => setShowLeaveConfirm(true),
              onLeaveConfirmDismiss: () => setShowLeaveConfirm(false),
              leaveModalIsTournament: Boolean(currentTournamentContext),
              onConfirmLeaveMatch: () => {
                setShowLeaveConfirm(false);
                void abandonCurrentMatch();
              },
            }}
            preGameDraw={{
              preGameDraw,
              onPregameTileTap,
            }}
          />
        </Suspense>
      ) : null}

      {overlayPayload ? (
        <Suspense fallback={null}>
          <MatchFoundOverlay
            payload={overlayPayload}
            yourUsername={authProfile?.username ?? 'Guest'}
            yourUserId={authUser?.id}
            onComplete={() => {
              setOverlayPayload(null);
            }}
            onRetryJoin={() => handleMatchmakingAutoJoin({ ...overlayPayload, joinFailed: false })}
            onBackToQueue={() => setOverlayPayload(null)}
          />
        </Suspense>
      ) : null}
      {abandonedMatchNotice ? (
        <GameOverlayPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Match abandoned"
            className="rh-leave-overlay"
          >
            <div
              className="rh-leave-card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
              }}
            >
              <h2 className="rh-leave-modal__title" style={{ margin: '0 0 10px' }}>
                {abandonedMatchNotice.title}
              </h2>
              <p className="rh-leave-modal__copy" style={{ margin: '0 auto 24px' }}>
                {abandonedMatchNotice.detail}
              </p>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  width: '100%',
                  maxWidth: '200px',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {abandonedMatchNotice.context === 'multiplayer' ? (
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={() => {
                      // Quick Match is the screen behind this notice (no room is joined): dismiss it.
                      setMpSubView('quick');
                      setAbandonedMatchNotice(null);
                    }}
                  >
                    Quick Match
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  className="rh-leave-modal__btn rh-leave-modal__btn--cancel"
                  onClick={() => {
                    setAppMode('home');
                    setAbandonedMatchNotice(null);
                  }}
                >
                  Go Home
                </Button>
              </div>
            </div>
          </div>
        </GameOverlayPortal>
      ) : null}
    </>
  );
}
