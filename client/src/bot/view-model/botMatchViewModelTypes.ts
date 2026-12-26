import type { RefObject, Dispatch, SetStateAction } from 'react';
import type { BoardHandle } from '../../components';
import type { MoveEntry } from '../../game/moveLogger';
import type { GameAnalysis } from '../../analyzer/moveAnalyzer';
import type { PlayerDecisionLedgerSummary } from '../../modules/review/reviewDecisionAccounting';
import type { ReviewCoachingFacts } from '../../analyzer/reviewCoachingFacts.ts';
import type { ReviewBatchState } from '../../modules/review/useReviewWorkerBatch.ts';
import type { ReviewCoachingFactsStore } from '../../modules/review/reviewCoachingFactsStore.ts';
import type { ReviewPositionSnapshotV2 } from '@racehorse/game-core/review';
import type { PivotalReviewSession, PivotalTurnReflection } from '../../training/pivotalReview/pivotalReviewStorage';
import type { PivotalTurnSelection } from '../../training/pivotalReview/pivotalTurnSelector';
import type { DailyFritzStartResponse } from '../../dailyFritz/api';
import type { JourneyMatchContext } from '../../modules/match/contracts/matchScreenProps';
import type { DailyFritzSetOverlayViewModel } from '../../dailyFritz/setOverlayViewModel';
import type { GhostCompletionResult } from '../../ghost/api';
import type { AppMode, BoardState, Move, PlacementPosition, Tile } from '../../types';
import type { MatchHistoryScrubberState } from '../../modules/replay/index.ts';
import type { DailyFritzLeaderboardRow } from '../../dailyFritz/api';
import type { GuidedMatchFinalDebrief } from '../../learn/guidedMatch/guidedMatchFinalDebrief';
import type { HandOverTileReveal } from '../../components/handOver/handOverCopy';
import type { AuthoredStep, FrozenLesson } from '../../learn/guidedAuthoring';
import type { HandLifecycleDebugSnapshot } from '../../modules/match/index.ts';
import type { GuidedMatchCaptureStatus } from '../../learn/guidedMatch/guidedMatchCapture';
import type { PreGameDrawState } from '../../match/preGameDraw/preGameDrawLogic';
import type { LearningCoachApi } from '../../learning/useLearningCoach';
import type { BotDealSize, BotMatchState } from '../../modules/match/runtime/botEngine.ts';
import type { BotChoice } from '../../modules/fritz/botHeuristics.ts';
import type { FritzTier } from '../../modules/fritz/fritzConfig.ts';
import type {
  BotHandReveal,
  GuidedCoachTip,
  GuidedCoachViewModel,
  GuidedLessonCoachContent,
} from '../botMatchScreenTypes';

export type BotMatchViewPreGameDraw = {
  drawState: PreGameDrawState | null;
  isPlayerPickEnabled: boolean;
  isOpponentThinking: boolean;
  resultMessage: string | null;
  handlePlayerTileTap: (tileId: string) => void;
};

export type BotMatchViewScoreToast = {
  eventId: number;
  kind: 'score' | 'notice';
  message: string;
  tone: 'you' | 'bot';
  visible: boolean;
  /** Compact HUD label (YOU / FRITZ / etc). */
  actorLabel?: string;
  /** Immediate points for this play (HUD chip value). */
  points?: number;
  /** Running turn total while a chain is live. */
  turnTotal?: number;
};

export type BotMatchViewFlyingTile = {
  x: number;
  y: number;
  toX: number;
  toY: number;
  id: number;
  /** Set only when this flight runs off the default length (Fritz's draws at fast pace). */
  ms?: number;
};

export type BotMatchNavigationViewModel = {
  onBack: () => void;
  onNavigate?: (mode: AppMode) => void;
  exitMatch: () => void;
  exitJourneyTrial: (markCompleteOnWin: boolean) => void;
  goHome: () => void;
  returnToFritzSetup: () => void;
  returnToLearn: () => void;
  startFreshMatch: () => void;
  /** Present only when the route can start a regular game from the Guided Match result. */
  startFirstRegularGame?: (() => void) | null;
  onProfileRefresh?: (() => Promise<void> | void) | null;
  onSaveGuestGame?: (() => void) | null;
  signUpInvite?: { text: string; actionLabel: string; onAction: () => void } | null;
  onDailyFritzGameComplete?: ((result: {
    winner: 'you' | 'bot' | null;
    yourScore: number;
    botScore: number;
    movesUsed: number;
    handsPlayed: number;
    currentHandIndex: number;
    moveLog: MoveEntry[];
  }) => void) | null;
};

export type BotMatchLayoutViewModel = {
  mode: 'bot' | 'ghost' | 'daily-fritz';
  winningScore: number;
  dealSize: BotDealSize;
  isDailyFritzMode: boolean;
  dailyFritzBoardHasPlay: boolean;
  isLessonLayoutMode: boolean;
  isGhostMode: boolean;
  isGuidedMode: boolean;
  isAuthoringMode: boolean;
  isAuthoringV2Mode: boolean;
  isGuidedV2Mode: boolean;
  isJourneyTrial: boolean;
  /** HUD context for a Journey trial; null for every other match. */
  journeyContext: JourneyMatchContext | null;
  isStandaloneFritzMatch: boolean;
  isPlayVsFritzGameOver: boolean;
  guidedV2BootError: string | null;
  enableGuidedMatchCandidateCapture: boolean;
  enableDailyFritzProfiling: boolean;
  userId: string | null;
  currentGlickoRating: number | null;
  matchStartGlickoRating: number | null;
  rootRef: RefObject<HTMLDivElement | null>;
  boardStageRef: RefObject<HTMLDivElement | null>;
  isTransitioningRef: RefObject<boolean>;
  isFullscreen: boolean;
  isMuted: boolean;
  setIsMuted: Dispatch<SetStateAction<boolean>>;
  toggleFullscreen: () => void;
  scoreTrackOpen: boolean;
  setScoreTrackOpen: Dispatch<SetStateAction<boolean>>;
  showLeaveConfirm: boolean;
  setShowLeaveConfirm: Dispatch<SetStateAction<boolean>>;
};

export type MatchHudViewModel = {
  opponentLabel: string;
  /** Opponent chip: the Fritz tier in Play vs Fritz, 'human' for the neutral mark on an untiered Fritz (Daily Fritz), null for no chip (Ghost). */
  opponentChip: FritzTier | 'human' | null;
  ghostSubLabel: string | null;
  botTurn: boolean;
  handActive: boolean;
  handReveal: BotHandReveal | null;
  preGameDrawActive: boolean;
  preGameDraw: BotMatchViewPreGameDraw;
  dailyFritzPackage: DailyFritzStartResponse | null;
  opponentPillRef: RefObject<HTMLButtonElement | null>;
  /** Mid-draw overlay count for Fritz rack; falls back to match hand length. */
  drawStepBotHandCount: number | null;
  /** Cadence theater phase for honest turn chrome. */
  fritzPresentation: import('../../modules/bot-turn/fritzPresentation.ts').FritzPresentationState | null;
};

export type BoardViewModel = {
  boardRef: RefObject<BoardHandle | null>;
  boneyardRef: RefObject<HTMLDivElement | null>;
  /** Presented (not authoritative) boneyard count while a draw sequence is being shown. */
  boneyardDisplayCount: number | null;
  /** Board to render: the live board, or a projected historical board while scrubbing. */
  displayBoard: BoardState | null;
  /** True while the player is parked on a past move — board interaction is suppressed. */
  viewingHistory: boolean;
  ghostBoardPulse: boolean;
  openEnds: number[];
  openEndsSum: number;
  scoreToast: BotMatchViewScoreToast | null;
  lastPlayedTile: Tile | null;
  selectedTile: Tile | null;
  onPositionClick: (position: PlacementPosition) => void;
  activePlacementMoves: Move[];
  lessonBoardPlacementMoves: Move[];
  isGhostMode: boolean;
  ghostAgreementType: 'agrees' | 'heuristic' | null;
  ghostPlayedTile: Tile | null;
  isJourneyTrial: boolean;
  guidedMatchCaptureStatus: GuidedMatchCaptureStatus;
  copyGuidedMatchCandidate: () => void;
  enableGuidedMatchCandidateCapture: boolean;
};

export type HandViewModel = {
  handAreaRef: RefObject<HTMLDivElement | null>;
  handTileSize: number;
  lessonHandRowCount: number;
  selectedTile: Tile | null;
  setSelectedTile: Dispatch<SetStateAction<Tile | null>>;
  setSelectedController: Dispatch<SetStateAction<'you' | 'bot' | null>>;
  handActive: boolean;
  botTurn: boolean;
  drawSequenceActive: boolean;
  drawPulseIndex: number | null;
  playableTileKeys: Set<string>;
  isGuidedMode: boolean;
  isDailyFritzMode: boolean;
  preGameDrawActive: boolean;
  guidedScoringTiles: Map<string, number>;
  showCoachedRecommendation: boolean;
  lessonRecommendedTileKey: string | null;
};

export type CoachViewModel = {
  coach: LearningCoachApi;
  guidedScoringTiles: Map<string, number>;
  showCoachedRecommendation: boolean;
  lessonRecommendedTileKey: string | null;
  playBestMove: () => void;
  guidedCoachTip: GuidedCoachTip | null;
  frozenLesson: FrozenLesson | null;
  showPlayerCoaching: boolean;
  lessonCoachVm: GuidedCoachViewModel | null;
  lessonCoachContent: GuidedLessonCoachContent;
  showFritzCoachingPanel: boolean;
  showLessonCoachPanel: boolean;
  lessonCoachPanelContent: {
    title: string;
    bodyParagraphs: string[];
    previewText: string;
    showMore: boolean;
    showFooter: boolean;
    progressChipLabel: string;
    contextChips: string[];
  } | null;
  lessonCoachProgressLabel: string;
  lessonCoachProgressPct: number;
  canPlayCoachedMove: boolean;
  playLessonBestMove: () => void;
  isGuidedMatchVictoryResult: boolean;
  guidedMatchFinalDebrief: GuidedMatchFinalDebrief | null;
  guidedMatchCaptureStatus: GuidedMatchCaptureStatus;
  guidedMatchCandidateSaveStatus: string | null;
  copyGuidedMatchCandidate: () => void;
  saveGuidedMatchCandidate: () => void;
  canSaveGuidedMatchCandidate: boolean;
  authoringSteps: AuthoredStep[];
  authoringNoteText: string;
  setAuthoringNoteText: Dispatch<SetStateAction<string>>;
  saveAuthoringNoteOnly: () => void;
  authoringV2PlayerMoveIndex: number;
  isAuthoringMode: boolean;
  isAuthoringV2Mode: boolean;
  isGuidedMode: boolean;
  showFullCoachTip: boolean;
  setShowFullCoachTip: Dispatch<SetStateAction<boolean>>;
  showRecommendation: boolean;
  setShowRecommendation: Dispatch<SetStateAction<boolean>>;
  guidedFritzAnchorRef: RefObject<HTMLButtonElement | null>;
  guidedBoneyardAnchorRef: RefObject<HTMLDivElement | null>;
};

export type ModalOverlayViewModel = {
  scoreTrackOpen: boolean;
  setScoreTrackOpen: Dispatch<SetStateAction<boolean>>;
  winningScore: number;
  opponentLabel: string;
  handReveal: BotHandReveal | null;
  handRevealProgress: number;
  handAdvanceError: string | null;
  showManualHandAdvance: boolean;
  ghostResultError: string | null;
  setGhostResultError: Dispatch<SetStateAction<string | null>>;
  isGuidedMode: boolean;
  isGuidedV2Mode: boolean;
  isDailyFritzMode: boolean;
  handRevealTileReveals: HandOverTileReveal[];
  coach: LearningCoachApi;
  advanceHand: () => void;
  retryHandAdvance: () => void;
  dailyFritzSetOverlay: DailyFritzSetOverlayViewModel | null;
  shareCopied: boolean;
  shareFailed: boolean;
  shareShared: boolean;
  handleShareResult: () => void;
  showPostGameOverlays: boolean;
  pivotalReviewOpen: boolean;
  pivotalSelection: PivotalTurnSelection | null;
  completePivotalTurnReview: (reflections: PivotalTurnReflection[]) => void;
  pivotalReviewSummary: PivotalReviewSession | null;
  postGameAnalysis: GameAnalysis | null;
  showPostGameReviewPrompt: boolean;
  savePivotalReviewSummary: () => void;
  openHandScopedReview: (handNumber: number) => void;
  openReviewGameFromPrompt: () => void;
  openReviewAtMove: (moveNumber: number) => void;
  costliestDecision: import('../../modules/review/usePostGamePivotalReview').CostliestDecision | null;
  skipPostGameReview: () => void;
  showPlayVsFritzResultOverlay: boolean;
  isJourneyTrial: boolean;
  ghostResultLoading: boolean;
  hasConfirmedFritzRatingUpdate: boolean;
  fritzNewGlickoRating: number | null;
  showFritzRatingSyncing: boolean;
  currentGlickoRating: number | null;
  matchStartGlickoRating: number | null;
  fritzGlickoDelta: number | null;
  ghostResult: GhostCompletionResult | null;
  botPostGameReviewEligible: boolean;
  postGameAnalysisPending: boolean;
  accuracyModelPending: boolean;
  reviewUnavailable: boolean;
  reviewUnavailableReason: import('../../modules/review/reviewCompletionClient').ReviewUnavailableReason | null;
  reviewWait: import('../../modules/review/reviewCompletionClient').ReviewWaitState | null;
  retryReview: () => Promise<void>;
  reviewRetryState: 'idle' | 'retrying' | 'cooldown' | 'error';
  decisionLedger: PlayerDecisionLedgerSummary | null;
  isPlayVsFritzGameOver: boolean;
  isGuidedMatchVictoryResult: boolean;
  isGhostMode: boolean;
  ghostSubLabel: string | null;
  guidedMatchFinalDebrief: GuidedMatchFinalDebrief | null;
  enableGuidedMatchCandidateCapture: boolean;
  guidedMatchCaptureStatus: GuidedMatchCaptureStatus;
  guidedMatchCandidateSaveStatus: string | null;
  dailyFritzRank: number | null;
  dailyFritzLeaderboard: DailyFritzLeaderboardRow[];
  ghostRatingDeltaLabel: string | null;
  ghostResultMessage: string;
  canSaveGuidedMatchCandidate: boolean;
  copyGuidedMatchCandidate: () => void;
  saveGuidedMatchCandidate: () => void;
  retryDailyFritzCompletion: () => void;
  reopenPostGameReview: () => void;
  navigation: BotMatchNavigationViewModel;
};

export type InGameOverlayViewModel = {
  flyingTiles: BotMatchViewFlyingTile[];
  isLessonLayoutMode: boolean;
  showFullCoachTip: boolean;
  showPlayerCoaching: boolean;
  lessonCoachVm: GuidedCoachViewModel | null;
  lessonCoachContent: GuidedLessonCoachContent;
  setShowFullCoachTip: Dispatch<SetStateAction<boolean>>;
  analyzerOpen: boolean;
  closeAnalyzer: () => void;
  currentAnalysis: GameAnalysis | null;
  reviewWorkerBatch: ReviewBatchState;
  decisionIdByMoveNumber: ReadonlyMap<number, string>;
  coachingFactsStore: ReviewCoachingFactsStore<ReviewCoachingFacts> | null;
  snapshotsByDecisionId: ReadonlyMap<string, ReviewPositionSnapshotV2>;
  /** Cohort-gated positional coaching prose (Gate 4). */
  enablePositionalExplanations: boolean;
  reviewerScopeHandNumber: number | null;
  reviewerInitialMoveIndex: number;
  opponentLabel: string;
  showDebug: boolean;
  botHand: string;
  openEnds: number[];
  lastBotChoice: BotChoice | null;
  showLeaveConfirm: boolean;
  setShowLeaveConfirm: Dispatch<SetStateAction<boolean>>;
  isJourneyTrial: boolean;
  isStandaloneFritzMatch: boolean;
  isDailyFritzMode: boolean;
  isGuidedMode: boolean;
  isGuidedV2Mode: boolean;
  isAuthoringMode: boolean;
  isAuthoringV2Mode: boolean;
  matchGameOver: boolean;
  navigation: Pick<
    BotMatchNavigationViewModel,
    'exitJourneyTrial' | 'exitMatch' | 'onProfileRefresh'
  >;
  abandonStandaloneFritzMatch: () => Promise<void>;
};

export type OverlayViewModel = {
  modals: ModalOverlayViewModel;
  inGame: InGameOverlayViewModel;
};

export type DebugViewModel = {
  showDebug: boolean;
  getDebugSnapshot: () => HandLifecycleDebugSnapshot;
  guidedInitSourceRef: RefObject<string | null>;
  lastDailyFlowLabelRef: RefObject<string>;
  dailyFritzSubmitSucceededRef: RefObject<boolean>;
  lastBotChoice: BotChoice | null;
};

export type MatchHistoryScrubberViewModel = {
  /** Whether the scrubber applies to this match mode (solo PvF / Ghost / Daily Fritz, in play). */
  enabled: boolean;
  state: MatchHistoryScrubberState;
};

export type BotMatchScreenViewModel = {
  match: BotMatchState;
  navigation: BotMatchNavigationViewModel;
  layout: BotMatchLayoutViewModel;
  hud: MatchHudViewModel;
  board: BoardViewModel;
  historyScrubber: MatchHistoryScrubberViewModel;
  hand: HandViewModel;
  coach: CoachViewModel;
  overlays: OverlayViewModel;
  debug: DebugViewModel;
};

export type BotMatchScreenViewProps = BotMatchScreenViewModel;
