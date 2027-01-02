import React, { Suspense, startTransition, useState } from 'react';
import { DailyLoadingScreen } from '../ui/DailyLoadingScreen';
import { ScreenLoader } from '../ui/ScreenLoader';
import AuthoringToolLockedScreen from '../screens/AuthoringToolLockedScreen';
import { UnratedPracticeChip } from '../bot/UnratedPracticeChip';
import { UnratedPracticeContext } from '../bot/unratedPracticeContext';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ensureGuestBeforePlay } from '../auth/guestStart';
import { isGuestUser } from '../auth/guestSession';
import { GUEST_PLAY_FUNNEL_ON } from '../config/guestPlayFunnelFeature';
import { resolveGuestTrialInvite } from '../guestFunnel/guestFunnelInvite';
import type {
  AppRoutesShellProps,
  AppRoutesNavigationProps,
  AppRoutesAuthProps,
  AppRoutesLearnProps,
  AppRoutesBotMatchProps,
  AppRoutesGhostProps,
  AppRoutesTournamentProps,
} from '../appRouteTypes';
import {
  clearJourneyActiveChallenge,
  getJourneyActiveChallenge,
  setJourneyActiveChallenge,
} from '../journey/journeyRuntime';
import { getJourneyStorageScopeId } from '../journey/journeyStorageScope';
import { buildJourneyMatchContext } from '../journey/journeyMatchContext';
import {
  abandonJourneyMatchAttempt,
  beginJourneyMatchAttempt,
  recordJourneyMatchOutcome,
} from '../journey/journeyMatchOutcome';

import { BotMatchScreen, PlayVsFritz, SinglePlayerHubScreen } from './screenPrefetch';
import { retryableLazy } from './retryableLazy';
import { AUTHORING_TOOLS_BUILT, JOURNEY_SCREEN_BUILT, notBuilt } from '../config/buildSurface';
import { resolveDefaultPvfFritzTier } from '../bot/pvfTierPreference';

const PuzzleRushScreen = retryableLazy(() => import('../puzzleRush/PuzzleRushScreen'));
const RacehorseJourneyScreen = retryableLazy(() => (JOURNEY_SCREEN_BUILT ? import('../journey/RacehorseJourneyScreen') : notBuilt('journey/RacehorseJourneyScreen')));
const JourneyComingSoonScreen = retryableLazy(() => import('../screens/JourneyComingSoonScreen'));
const NoBrainerLabScreen = retryableLazy(() => import('../practice/NoBrainerLabScreen'));
const GhostSetupScreen = retryableLazy(() => import('../ghost/GhostSetupScreen'));
const RacehorseHomeScreen = retryableLazy(() => import('../screens/HomeScreen'));
const LearnHome = retryableLazy(() => import('../learn/LearnHome'));
// Admin authoring tools: website only (the iOS bundle does not include them; see config/buildSurface.ts).
const GuidedMatchRecorderScreen = retryableLazy(() =>
  AUTHORING_TOOLS_BUILT ? import('../learn/guidedMatch/GuidedMatchRecorderScreen') : notBuilt('GuidedMatchRecorderScreen'),
);
const GuidedMatchAnnotatorScreen = retryableLazy(() =>
  AUTHORING_TOOLS_BUILT ? import('../learn/guidedMatch/GuidedMatchAnnotatorScreen') : notBuilt('GuidedMatchAnnotatorScreen'),
);
const LearnHowToPlayRacehorse = retryableLazy(() => import('../learn/LearnHowToPlayRacehorse'));

/**
 * The first real game after Guided Match: a regular Play vs Fritz match with no setup screen. Guided flags off, the player's stored
 * tier (else 'standard'), 7-tile deal, a guest session first (as the setup screen does). `afterSetup` runs once the settings are in.
 */
function startRegularGameVsFritz(args: {
  auth: AppRoutesAuthProps;
  learn: AppRoutesLearnProps;
  botMatch: AppRoutesBotMatchProps;
  setAppMode: AppRoutesNavigationProps['setAppMode'];
  afterSetup?: () => void;
}) {
  const { auth, learn, botMatch, setAppMode, afterSetup } = args;
  void ensureGuestBeforePlay(Boolean(auth.authUser), auth.ensureGuestSession).then(() =>
    startTransition(() => {
      learn.setIsGuidedMode(false);
      learn.setIsGuidedV2Mode(false);
      botMatch.setBotFritzTier(resolveDefaultPvfFritzTier());
      botMatch.setBotDealSize(7);
      afterSetup?.();
      setAppMode('bot');
    }),
  );
}

export function HomeRoute({
  shell,
  navigation,
  auth,
  tournament: tournamentProps,
  learn,
  botMatch,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  tournament: AppRoutesTournamentProps;
  learn: AppRoutesLearnProps;
  botMatch: AppRoutesBotMatchProps;
}) {
  const { withAuthModals } = shell;
  const { setAppMode } = navigation;
  const { handleOpenAuthModal, handleSignOut } = auth;
  const { setIsGuidedMode, setIsGuidedV2Mode } = learn;
  const { setBotFritzTier, setBotDealSize } = botMatch;
  // Same start as Learn's Guided Match card. If the bundled lesson can't start, fall back to the Learn hub,
  // which shows the reason, instead of leaving the tap with no effect.
  const startGuidedGame = async () => {
    let start: { route: 'v1' | 'v2' | null };
    try {
      const { resolveGuidedMatchStart } = await import('../learn/lessonV2');
      start = resolveGuidedMatchStart();
    } catch {
      // A failed chunk load must not leave the tap with no effect either.
      start = { route: null };
    }
    if (!start.route) {
      setAppMode('learn');
      return;
    }
    setIsGuidedMode(start.route === 'v1');
    setIsGuidedV2Mode(start.route === 'v2');
    setBotFritzTier('standard');
    setBotDealSize(7);
    setAppMode('bot');
  };
  return withAuthModals(
    <ErrorBoundary context="home">
      <Suspense fallback={<ScreenLoader label="Loading Home…" />}>
        <RacehorseHomeScreen
          setAppMode={setAppMode}
          onOpenAuth={handleOpenAuthModal}
          onSignOut={handleSignOut}
          tournament={tournamentProps.tournament}
          onStartGuidedGame={startGuidedGame}
          onOpenHowToPlay={() => {
            learn.setLearnHowToPlayOpen(true);
            setAppMode('learn');
          }}
          onStartRegularGame={() => startRegularGameVsFritz({ auth, learn, botMatch, setAppMode })}
        />
      </Suspense>
    </ErrorBoundary>,
  );
}

export function NoBrainerRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="no-brainer">
        <Suspense fallback={<ScreenLoader label="Loading The Lab…" />}>
          <NoBrainerLabScreen
            userId={authUser?.id ?? null}
            onBack={() => setAppMode('learn')}
          />
        </Suspense>
      </ErrorBoundary>
    </div>,
  );
}

export function LearnRoute({
  shell,
  navigation,
  auth,
  learn,
  botMatch,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  learn: AppRoutesLearnProps;
  botMatch: AppRoutesBotMatchProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { handleOpenAuthModal, handleSignOut, isAdmin } = auth;
  const {
    showLearnAdminView,
    canOpenHowToPlayPreview,
    learnHowToPlayOpen,
    setLearnHowToPlayOpen,
    setIsGuidedMode,
    setIsAuthoringMode,
    setIsAuthoringV2Mode,
    setIsGuidedV2Mode,
  } = learn;
  const { setBotFritzTier, setBotDealSize } = botMatch;

  if (learnHowToPlayOpen && canOpenHowToPlayPreview) {
    return withAuthModals(
      <div className={appRootClassName}>
        <ErrorBoundary context="learn-how-to-play">
        <Suspense fallback={<ScreenLoader label="Loading Learn…" />}>
          <LearnHowToPlayRacehorse
            onBack={() => setLearnHowToPlayOpen(false)}
            onNavigate={setAppMode}
            onStartGuidedMatch={async () => {
              setLearnHowToPlayOpen(false);
              const { resolveGuidedMatchStart } = await import('../learn/lessonV2');
              const start = resolveGuidedMatchStart();
              if (!start.route) return;
              setIsGuidedMode(start.route === 'v1');
              setIsGuidedV2Mode(start.route === 'v2');
              setBotFritzTier('standard');
              setBotDealSize(7);
              setAppMode('bot');
            }}
          />
        </Suspense>
        </ErrorBoundary>
      </div>
    );
  }
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="learn">
      <Suspense fallback={<ScreenLoader label="Loading Learn Mode…" />}>
        <LearnHome
          onBack={() => setAppMode('home')}
          onNavigate={setAppMode}
          onOpenAuth={handleOpenAuthModal}
          onSignOut={handleSignOut}
          isAdmin={isAdmin}
          showAdminView={Boolean(isAdmin && showLearnAdminView)}
          canOpenHowToPlay={canOpenHowToPlayPreview}
          onOpenHowToPlay={
            canOpenHowToPlayPreview ? () => setLearnHowToPlayOpen(true) : undefined
          }
          onStartGuidedGame={() => {
            setIsGuidedMode(true);
            setBotFritzTier('standard');
            setBotDealSize(7);
            setAppMode('bot');
          }}
          onStartGuidedAuthoring={() => {
            setIsAuthoringMode(true);
            setBotFritzTier('elite');
            setBotDealSize(7);
            setAppMode('bot');
          }}
          onFreezeLesson={async () => {
            const { loadAuthoringSession, saveFrozenLesson } = await import('../learn/guidedAuthoring');
            const session = loadAuthoringSession();
            if (session) {
              saveFrozenLesson(session);
            }
          }}
          onStartGuidedV2Game={async () => {
            const { resolveGuidedMatchStart } = await import('../learn/lessonV2');
            const start = resolveGuidedMatchStart();
            if (!start.route) return;
            setIsGuidedMode(start.route === 'v1');
            setIsGuidedV2Mode(start.route === 'v2');
            setBotFritzTier('standard');
            setBotDealSize(7);
            setAppMode('bot');
          }}
          onStartAuthoringV2={() => {
            setIsAuthoringV2Mode(true);
            setBotFritzTier('elite');
            setBotDealSize(7);
            setAppMode('bot');
          }}
          onStartGuidedMatchRecorder={() => {
            setAppMode('guidedMatchRecorder');
          }}
          onOpenGuidedMatchAnnotator={() => {
            setAppMode('guidedMatchAnnotator');
          }}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

/**
 * The Guided Match recorder and annotator are authoring tools: the buttons that open them only render in the admin view,
 * and the same must hold for their URLs. A visitor (or a signed-in player who is not the admin) gets a "not available"
 * page; while auth is still loading nobody is judged yet, so an admin does not see the locked page flash.
 */
function authoringToolGate(
  shell: AppRoutesShellProps,
  navigation: AppRoutesNavigationProps,
  auth: Pick<AppRoutesAuthProps, 'isAdmin' | 'authLoading'>,
): React.ReactNode | null {
  const { withAuthModals, appRootClassName } = shell;
  if (auth.authLoading) {
    return withAuthModals(
      <div className={appRootClassName}>
        <ScreenLoader label="Loading…" />
      </div>,
    );
  }
  if (!auth.isAdmin) {
    return withAuthModals(
      <div className={appRootClassName}>
        <AuthoringToolLockedScreen onBack={() => navigation.setAppMode('learn')} />
      </div>,
    );
  }
  return null;
}

export function GuidedMatchAnnotatorRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const gate = authoringToolGate(shell, navigation, auth);
  if (gate) return gate;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="guided-match-annotator">
      <Suspense fallback={<ScreenLoader label="Loading Guided Match Annotator…" />}>
        <GuidedMatchAnnotatorScreen
          onBack={() => setAppMode('learn')}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function GuidedMatchRecorderRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const gate = authoringToolGate(shell, navigation, auth);
  if (gate) return gate;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="guided-match-recorder">
      <Suspense fallback={<ScreenLoader label="Loading Guided Match Recorder…" />}>
        <GuidedMatchRecorderScreen
          onBack={() => setAppMode('learn')}
          onNavigate={setAppMode}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function BotSetupRoute({
  shell,
  navigation,
  auth,
  botMatch,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  botMatch: AppRoutesBotMatchProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { setAuthModalOpen, handleSignOut, authUser, ensureGuestSession } = auth;
  const { setBotFritzTier, setBotDealSize, setBotUnratedPractice } = botMatch;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="bot-setup">
      <Suspense fallback={<ScreenLoader label="Loading Fritz Setup…" />}>
        <PlayVsFritz
          onStart={({ difficulty, dealSize }) => {
            setBotFritzTier(difficulty);
            setBotDealSize(dealSize);
            // A game started from setup is a normal (rateable) one, whatever came before.
            setBotUnratedPractice(false);
            // A visitor with no session gets a guest one first, so the game is recorded; it never holds up the match.
            // The match screen's first render is about 105 ms of synchronous work at 4x CPU (hooks, screen, commit); as a plain update it runs in
            // one task inside the click. As a transition React slices it and yields, so the tap is not blocked (the setup screen stays up until it is ready).
            void ensureGuestBeforePlay(Boolean(authUser), ensureGuestSession).then(() => startTransition(() => setAppMode('bot')));
          }}
          onBack={() => setAppMode('singlePlayerHub')}
          onNavigate={setAppMode}
          onOpenAuth={() => setAuthModalOpen(true)}
          onSignOut={handleSignOut}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function BotMatchRoute({
  shell,
  navigation,
  auth,
  learn,
  botMatch,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  learn: AppRoutesLearnProps;
  botMatch: AppRoutesBotMatchProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { isAdmin, authUser, authProfile, refreshAuthProfile, applyProfilePatch, setAuthModalOpen } = auth;
  const { setIsGuidedMode, setIsAuthoringMode, setIsAuthoringV2Mode, setIsGuidedV2Mode } = learn;
  const {
    botDealSize,
    botFritzTier,
    botUnratedPractice,
    isGuidedMode,
    isAuthoringMode,
    isAuthoringV2Mode,
    isGuidedV2Mode,
  } = botMatch;
  const journeyChallenge = getJourneyActiveChallenge();
  // The unrated Fritz practice game from Quick Match. It is handed NO user: the bot screen then behaves exactly as it does for a guest, which is the
  // existing path that never registers a match with the server (no `bot-matches/local/start`), never reads or writes a rating, and deals locally.
  // Nothing user-derived (rating, profile patch, "save this game") is passed either.
  const unratedPractice =
    botUnratedPractice && !journeyChallenge && !isGuidedMode && !isAuthoringMode && !isAuthoringV2Mode && !isGuidedV2Mode;
  // Bumped to remount the match screen as a brand-new regular game (nothing of the finished Guided Match survives).
  const [matchGeneration, setMatchGeneration] = useState(0);
  return withAuthModals(
    <div className={appRootClassName}>
      {unratedPractice ? <UnratedPracticeChip /> : null}
      <Suspense fallback={<ScreenLoader label="Loading Fritz Match…" />}>
        <ErrorBoundary context="bot-match">
        {auth.authLoading ? <ScreenLoader label="Loading player…" /> : <UnratedPracticeContext.Provider value={unratedPractice}><BotMatchScreen
          key={matchGeneration}
          onBack={() => {
            if (journeyChallenge) {
              // Leaving without a recorded result is an abandonment (a no-op once a win/loss is recorded).
              // Read at call time: a rematch swaps the attempt in module state without re-rendering this route.
              abandonJourneyMatchAttempt(getJourneyActiveChallenge()?.attemptId);
              clearJourneyActiveChallenge();
              setAppMode('journey');
              return;
            }
            // The practice game came from Quick Match: leaving it goes back there (a new search is one tap away).
            if (unratedPractice) {
              setAppMode('multiplayer');
              return;
            }
            // Guided Match is launched from Learn, so leaving it goes back there.
            const shouldReturnToLearn = isGuidedMode || isGuidedV2Mode;
            const shouldReturnHome = isAuthoringMode || isAuthoringV2Mode;
            setIsGuidedMode(false);
            setIsAuthoringMode(false);
            setIsAuthoringV2Mode(false);
            setIsGuidedV2Mode(false);
            setAppMode(shouldReturnToLearn ? 'learn' : shouldReturnHome ? 'home' : 'singlePlayerHub');
          }}
          onNavigate={(mode) => {
            if (journeyChallenge) {
              // Read at call time: a rematch swaps the attempt in module state without re-rendering this route.
              abandonJourneyMatchAttempt(getJourneyActiveChallenge()?.attemptId);
              clearJourneyActiveChallenge();
            }
            if (mode === 'learn') {
              setIsGuidedMode(false);
              setIsAuthoringMode(false);
              setIsAuthoringV2Mode(false);
              setIsGuidedV2Mode(false);
            }
            setAppMode(mode);
          }}
          dealSize={journeyChallenge?.dealSize ?? botDealSize}
          fritzTier={journeyChallenge?.fritzTier ?? botFritzTier}
          winningScore={journeyChallenge?.winningScore ?? 60}
          matchRuleOverrides={
            journeyChallenge
              ? {
                  blockedHandRule: journeyChallenge.blockedHandRule,
                  endHandBonus: journeyChallenge.endHandBonus,
                  scoringMultiple: journeyChallenge.scoringMultiple,
                  scoreHandicap: journeyChallenge.scoreHandicap,
                }
              : undefined
          }
          journeyTrial={
            journeyChallenge
              ? {
                  nodeId: journeyChallenge.nodeId,
                  nodeTitle: journeyChallenge.nodeTitle,
                  // Always set at launch; '' (never recorded) only if something launched a trial without one.
                  attemptId: journeyChallenge.attemptId ?? '',
                  context: buildJourneyMatchContext(journeyChallenge),
                }
              : null
          }
          onJourneyTrialSettled={
            journeyChallenge
              ? (result) => {
                  // The one place a Journey match result is recorded — at game over, not on navigation.
                  recordJourneyMatchOutcome(result);
                }
              : undefined
          }
          onJourneyTrialRematch={
            journeyChallenge
              ? (previousAttemptId) => {
                  abandonJourneyMatchAttempt(previousAttemptId);
                  const next = beginJourneyMatchAttempt(getJourneyActiveChallenge() ?? journeyChallenge);
                  setJourneyActiveChallenge(next);
                  return next.attemptId ?? null;
                }
              : undefined
          }
          onJourneyTrialComplete={(result) => {
            // Navigation only. Completion is recorded at game over via `onJourneyTrialSettled`;
            // anything that reaches here without a recorded result is an abandonment.
            abandonJourneyMatchAttempt(result.attemptId);
            clearJourneyActiveChallenge();
            setAppMode('journey');
          }}
          isGuidedMode={isGuidedMode}
          isAuthoringMode={isAuthoringMode}
          isAuthoringV2Mode={isAuthoringV2Mode}
          isGuidedV2Mode={isGuidedV2Mode}
          enableGuidedMatchCandidateCapture={
            Boolean(isAdmin) &&
            !journeyChallenge &&
            !isGuidedMode &&
            !isAuthoringMode &&
            !isAuthoringV2Mode &&
            !isGuidedV2Mode &&
            botFritzTier === 'standard' &&
            botDealSize === 7
          }
          userId={unratedPractice ? null : authUser?.id ?? null}
          username={unratedPractice ? null : authProfile?.username ?? null}
          currentGlickoRating={unratedPractice ? null : authProfile?.glicko_rating ?? null}
          currentGlickoRd={unratedPractice ? null : authProfile?.glicko_rd ?? null}
          currentGlickoVol={unratedPractice ? null : authProfile?.glicko_vol ?? null}
          rankedGamesPlayed={unratedPractice ? null : authProfile?.ranked_games_played ?? null}
          onProfileRefresh={unratedPractice ? undefined : refreshAuthProfile}
          onProfilePatch={unratedPractice ? undefined : applyProfilePatch}
          onStartFirstRegularGame={
            (isGuidedMode || isGuidedV2Mode) && !journeyChallenge
              ? () =>
                  startRegularGameVsFritz({
                    auth,
                    learn,
                    botMatch,
                    setAppMode,
                    afterSetup: () => setMatchGeneration((n) => n + 1),
                  })
              : null
          }
          onSaveGuestGame={
            !unratedPractice && isGuestUser(authUser) && !journeyChallenge && !isGuidedMode && !isGuidedV2Mode && !isAuthoringMode && !isAuthoringV2Mode
              ? () => setAuthModalOpen(true)
              : null
          }
          signUpInvite={
            GUEST_PLAY_FUNNEL_ON
              ? resolveGuestTrialInvite({
                  enabled: true,
                  signedIn: Boolean(authUser),
                  onOpenAuth: () => setAuthModalOpen(true),
                  excluded: { unratedPractice, journeyChallenge, guided: isGuidedMode || isGuidedV2Mode, authoring: isAuthoringMode || isAuthoringV2Mode },
                })
              : null
          }
        /></UnratedPracticeContext.Provider>}
        </ErrorBoundary>
      </Suspense>
    </div>
  );
}

export function GhostSetupRoute({
  shell,
  navigation,
  auth,
  ghost,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  ghost: AppRoutesGhostProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, authProfile, setAuthModalOpen, handleSignOut } = auth;
  const { setGhostProfile, setGhostOpponentName, setGhostOpponentUserId } = ghost;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="ghost-setup">
      <Suspense fallback={<ScreenLoader label="Loading Ghost Setup…" />}>
        <GhostSetupScreen
          userId={authUser?.id ?? null}
          fritzGamesPlayed={authUser && !authProfile ? null : authProfile?.ranked_games_played ?? 0}
          onBack={() => setAppMode('singlePlayerHub')}
          onNavigate={setAppMode}
          onOpenAuth={() => setAuthModalOpen(true)}
          onSignOut={handleSignOut}
          onStart={(summary, opponentName, opponentUserId) => {
            setGhostProfile(summary);
            setGhostOpponentName(opponentName);
            setGhostOpponentUserId(opponentUserId);
            setAppMode('ghost');
          }}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function GhostMatchRoute({
  shell,
  navigation,
  auth,
  ghost,
  botMatch,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  ghost: AppRoutesGhostProps;
  botMatch: AppRoutesBotMatchProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, authProfile, refreshAuthProfile, applyProfilePatch } = auth;
  const { ghostProfile, setGhostProfile, ghostOpponentName, ghostOpponentUserId } = ghost;
  const { botDealSize } = botMatch;
  return withAuthModals(
    <div className={appRootClassName}>
      <Suspense fallback={<ScreenLoader label="Loading Ghost Match…" />}>
        <ErrorBoundary context="bot-match">
        <BotMatchScreen
          onBack={() => setAppMode('singlePlayerHub')}
          onNavigate={setAppMode}
          dealSize={botDealSize}
          mode="ghost"
          userId={authUser?.id ?? null}
          username={authProfile?.username ?? null}
          opponentName={ghostOpponentName}
          opponentUserId={ghostOpponentUserId}
          currentGlickoRating={authProfile?.glicko_rating ?? null}
          ghostProfile={ghostProfile}
          onGhostProfileChange={setGhostProfile}
          onProfileRefresh={refreshAuthProfile}
          onProfilePatch={applyProfilePatch}
        />
        </ErrorBoundary>
      </Suspense>
    </div>
  );
}

export function SinglePlayerHubRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { authUser, isAdmin, handleOpenAuthModal, handleSignOut } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="single-player-hub">
      <Suspense fallback={<ScreenLoader label="Loading Single Player…" />}>
        <SinglePlayerHubScreen
          userId={authUser?.id ?? null}
          isAdmin={isAdmin}
          onBack={() => setAppMode('home')}
          onNavigate={setAppMode}
          onOpenAuth={handleOpenAuthModal}
          onSignOut={handleSignOut}
        />
      </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function PuzzleRushRoute({
  shell,
  navigation,
  auth,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { handleOpenAuthModal, handleSignOut } = auth;
  return withAuthModals(
    <div className={appRootClassName}>
      <ErrorBoundary context="puzzle-rush">
        <Suspense fallback={<DailyLoadingScreen daily="rush" onBack={() => setAppMode('home')} />}>
          {/* Puzzle Rush is the daily puzzle now, so back returns Home — the ladder
              screen behind 'daily' is no longer a reachable destination. */}
          <PuzzleRushScreen
            onBack={() => setAppMode('home')}
            onNavigate={setAppMode}
            onOpenAuth={handleOpenAuthModal}
            onSignOut={handleSignOut}
          />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function JourneyRoute({
  shell,
  navigation,
  auth,
  botMatch,
}: {
  shell: AppRoutesShellProps;
  navigation: AppRoutesNavigationProps;
  auth: AppRoutesAuthProps;
  botMatch: AppRoutesBotMatchProps;
}) {
  const { withAuthModals, appRootClassName } = shell;
  const { setAppMode } = navigation;
  const { isAdmin, handleOpenAuthModal, handleSignOut } = auth;
  const { setBotFritzTier, setBotDealSize } = botMatch;
  // Journey is gated to the admin account while it's reworked (see
  // JourneyComingSoonScreen) — everyone else, including direct navigation,
  // lands on the coming-soon placeholder instead of the real trail.
  if (!isAdmin || !JOURNEY_SCREEN_BUILT) {
    return withAuthModals(
      <div className={appRootClassName}>
        <Suspense fallback={<ScreenLoader label="Loading Journey…" />}>
          <ErrorBoundary context="journey-coming-soon">
            <JourneyComingSoonScreen
              onBack={() => setAppMode('singlePlayerHub')}
              onNavigate={setAppMode}
              onOpenAuth={handleOpenAuthModal}
              onSignOut={handleSignOut}
            />
          </ErrorBoundary>
        </Suspense>
      </div>
    );
  }
  // Journey data is namespaced per signed-in user; wait for auth so the trail never renders (or
  // writes) under the wrong namespace.
  if (auth.authLoading) {
    return withAuthModals(
      <div className={appRootClassName}>
        <ScreenLoader label="Loading Journey…" />
      </div>
    );
  }
  return withAuthModals(
    <div className={appRootClassName}>
      <Suspense fallback={<ScreenLoader label="Loading Journey…" />}>
        <ErrorBoundary context="journey">
        <RacehorseJourneyScreen
          key={getJourneyStorageScopeId()}
          onBack={() => setAppMode('singlePlayerHub')}
          onNavigate={setAppMode}
          onOpenAuth={handleOpenAuthModal}
          onSignOut={handleSignOut}
          onStartBotTrial={(challenge) => {
            // Start the attempt here, in the launch event, so the match has a stable attempt identity.
            setJourneyActiveChallenge(beginJourneyMatchAttempt(challenge));
            setBotFritzTier(challenge.fritzTier);
            setBotDealSize(challenge.dealSize);
            setAppMode('bot');
          }}
        />
        </ErrorBoundary>
      </Suspense>
    </div>
  );
}
