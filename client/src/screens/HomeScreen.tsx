import { useHomeCommandCenter } from '../home/useHomeCommandCenter';
import type { AppRoutesTournamentProps } from '../appRouteTypes';
import { useState, type CSSProperties } from 'react';
import { getLocalDateKey } from '../dailyPuzzle/date';
import { GlobalNav } from '../components';
import { Button } from '../components/primitives';
import { getHomeDailyCardState, getHomeDailyResultCopy, getHomeFritzCardState, getHomeFritzCardView, HOME_FRITZ_NOT_ON_LEADERBOARD_COPY, HOME_FRITZ_UNRANKED_COPY } from '../home/homeDailyCardPresentation';
import { MODE_BAR_ACCENT, modeBarLabelColor } from '../components/nav/modeBarAccent';
import { tournamentTabHidden } from '../components/nav/appPrimaryTabs';
import { HomeStreakStrip } from '../home/components/HomeStreakStrip';
import { FirstGameCard, GUIDED_COPY, HowToPlayLink, REGULAR_COPY, WELCOME_COPY } from '../home/components/HomeFirstGameCard';
import {
  hasFinishedWithFirstGameCard,
  isNewPlayer,
  markFirstGameCardDone,
  pickFirstGameCard,
} from '../home/firstGameCardPolicy';
import { getFirstRegularGameState, markFirstRegularGameNew } from '../home/firstRegularGamePolicy';
import { markWelcomeStepDone, pickWelcomeStep, shouldShowWelcomeCard } from '../home/welcomeStepPolicy';
import { WELCOME_MODAL_VISIBLE } from '../components/welcomeModalPolicy.ts';
import './RacehorseHomeArt.css';
import { isSpectatorModeEnabled } from '../config/spectatorModeFeature.ts';
import { isGuestPlayEnabled } from '../config/guestPlayFeature';
import { LegalFooter } from '../legal/LegalFooter';
// One AppMode, defined in ../types. A local copy here drifted the moment a
// mode was added elsewhere — which is what `settings` did.
import type { AppMode } from '../types';

/** The one line a first-time visitor reads: what this is and that solo play is free. */
export const HOME_SIGNED_OUT_HERO = 'Competitive dominoes. Race Fritz to 60. Free, no account needed to play solo.';
/** Permanent signed-out way into the free guided match (the first-game card is dismissible; this is not). */
export const HOME_GUIDED_ENTRY_LABEL = 'New here? Play the guided match \u2014 free';

// Each destination in the mode row takes its area's accent (the same mapping the top nav uses).
// Live Now (spectator flag) is not a primary area: its own token, so no two tabs share a colour.
const LIVE_NOW_ACCENT = 'var(--accent-blue)';

const coreTabs: { label: string; color: string; labelColor: string; icon: 'robot' | 'users' | 'cap' | 'trophy' | 'medal'; mode: AppMode }[] = [
  { label: 'Multiplayer', color: MODE_BAR_ACCENT.multiplayer, labelColor: modeBarLabelColor('multiplayer'), icon: 'users', mode: 'multiplayer' },
  { label: 'Single Player', color: MODE_BAR_ACCENT.solo, labelColor: modeBarLabelColor('solo'), icon: 'robot', mode: 'singlePlayerHub' },
  { label: 'Tournament', color: MODE_BAR_ACCENT.tournament, labelColor: modeBarLabelColor('tournament'), icon: 'trophy', mode: 'tournament' },
  { label: 'Social', color: MODE_BAR_ACCENT.social, labelColor: modeBarLabelColor('social'), icon: 'medal', mode: 'feed' },
  { label: 'Learn', color: MODE_BAR_ACCENT.learn, labelColor: modeBarLabelColor('learn'), icon: 'cap', mode: 'learn' },
];

export function getHomeTabs(spectatorEnabled = isSpectatorModeEnabled(), hideTournament = tournamentTabHidden()) {
  // Web: Tournament is listed, plain (its hub shows a neutral "not running right now" state while tournaments are off; no Soon badge).
  // The native app has no Tournament tab and no entry point while they are off (see tournamentTabHidden).
  const tabs = hideTournament ? coreTabs.filter((tab) => tab.mode !== 'tournament') : coreTabs;
  return spectatorEnabled
    ? [{ label: 'Live Now', color: LIVE_NOW_ACCENT, labelColor: LIVE_NOW_ACCENT, icon: 'users' as const, mode: 'live' as const }, ...tabs]
    : tabs;
}

const tabs = getHomeTabs();

function TabIcon({ icon, color, size = 22 }: { icon: (typeof tabs)[number]['icon']; color: string; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    xmlns: 'http://www.w3.org/2000/svg',
  } as const;

  if (icon === 'robot') {
    return (
      <svg {...common}>
        {/* Head */}
        <rect x="4" y="7.5" width="16" height="11.5" rx="2.5" stroke={color} strokeWidth="1.7" />
        {/* Eyes */}
        <circle cx="9" cy="12.5" r="1.6" fill={color} />
        <circle cx="15" cy="12.5" r="1.6" fill={color} />
        {/* Mouth */}
        <path d="M9.5 16h5" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
        {/* Antenna stem */}
        <path d="M12 7.5V5" stroke={color} strokeWidth="1.7" strokeLinecap="round" />
        {/* Antenna tip */}
        <circle cx="12" cy="4.2" r="1.2" fill={color} />
      </svg>
    );
  }

  if (icon === 'users') {
    return (
      <svg {...common}>
        <circle cx="9" cy="9" r="2.4" stroke={color} strokeWidth="1.8" />
        <circle cx="15.5" cy="10" r="2.1" stroke={color} strokeWidth="1.8" />
        <path d="M4.7 18c1-2.4 3-3.8 5.9-3.8 2.4 0 4.1.9 5.2 2.8" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
        <path d="M14.7 14.8c1.8 0 3.3.8 4.3 2.4" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }

  if (icon === 'cap') {
    return (
      <svg {...common}>
        <path d="M3.5 9.5L12 5.5L20.5 9.5L12 13.5L3.5 9.5Z" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M7 11.5v3.1L12 17l5-2.4v-3.1" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
    );
  }

  if (icon === 'trophy') {
    return (
      <svg {...common}>
        <path
          d="M8 7h8v2.5c0 3-1.7 5.2-4 5.2s-4-2.2-4-5.2V7zM6 7h2M16 7h2M9.3 14.7v1.6c0 1.4 1.2 2.7 2.7 2.7s2.7-1.3 2.7-2.7v-1.6M8.8 19h6.4"
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <path d="M12 15C15.3137 15 18 12.3137 18 9C18 5.68629 15.3137 3 12 3C8.68629 3 6 5.68629 6 9C6 12.3137 8.68629 15 12 15Z" stroke={color} strokeWidth="1.8"/>
      <path d="M8.21 13.89L7 21L12 19L17 21L15.79 13.88" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function StatusRow({
  status,
  color = 'var(--accent-green)',
  accentColor = 'var(--tier-rookie)',
  onRetry,
  unknownLabel = 'Status unavailable',
}: {
  status: 'started' | 'none' | 'unknown' | 'loading' | 'locked';
  color?: string;
  accentColor?: string;
  /** Offered beside "Status unavailable": on a short screen a Retry below the card is clipped, so it lives on the status line. */
  onRetry?: () => void;
  /** What the "unknown" row says; a rate-limited answer says to wait rather than that something broke. */
  unknownLabel?: string;
}) {
  if (status === 'started') {
    return (
      <div className="home-card-status mt-6 flex items-center gap-3 text-[15px]">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border" style={{ borderColor: `color-mix(in srgb, ${color} 65%, transparent)` }}>
          <div className="h-2 w-2 rounded-full" style={{ backgroundColor: accentColor }} />
        </span>
        <span className="font-medium" style={{ color: accentColor }}>In Progress</span>
      </div>
    );
  }
  if (status === 'loading' || status === 'locked') {
    return (
      <div className="home-card-status mt-6 flex items-center gap-3 text-[15px]">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/20">
          <div className="h-2 w-2 rounded-full bg-white/25" />
        </span>
        <span style={{ color: 'var(--text-muted)' }}>{status === 'loading' ? 'Checking today…' : 'Locked today'}</span>
      </div>
    );
  }
  if (status === 'unknown') {
    return (
      <div className="home-card-status mt-6 flex items-center gap-3 text-[15px]">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/20">
          <div className="h-2 w-2 rounded-full bg-white/25" />
        </span>
        <span style={{ color: 'var(--text-muted)' }}>{unknownLabel}</span>
        {onRetry && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={onRetry}
            className="home-card-retry"
            style={{ minHeight: 44, margin: '-12px 0 -12px -4px', padding: '0 8px', color: accentColor, fontWeight: 700, position: 'relative', zIndex: 1 }}
          >
            Retry
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="home-card-status mt-6 flex items-center gap-3 text-[15px]">
      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/20">
        <div className="h-2 w-2 rounded-full bg-white/25" />
      </span>
      <span className="text-[var(--text-muted)]">Not played yet today</span>
    </div>
  );
}

const hasSeenWelcome = () => {
  try {
    return window.localStorage.getItem('hasSeenWelcome') != null;
  } catch {
    return false; // blocked storage: the modal cannot be known to be done, so the card waits
  }
};

export default function RacehorseHomeScreen({
  setAppMode,
  onOpenAuth,
  onSignOut,
  tournament,
  onStartGuidedGame,
  onStartRegularGame,
  onOpenHowToPlay,
}: {
  setAppMode?: (mode: AppMode) => void;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  tournament: AppRoutesTournamentProps['tournament'];
  /** Starts the coached Guided Match directly. Without it the first-game card is not offered. */
  onStartGuidedGame?: () => void;
  /** Starts a regular Play vs Fritz game with no setup (the follow-up after Guided Match). Without it that card is not offered. */
  onStartRegularGame?: () => void;
  /** Opens the How to Play screen. Without it the guided entries show no "or read How to Play first" link. */
  onOpenHowToPlay?: () => void;
}) {
  const navigate = (mode: AppMode) => setAppMode?.(mode);
  const [firstGameDone, setFirstGameDone] = useState(hasFinishedWithFirstGameCard);
  const [regularState] = useState(getFirstRegularGameState);
  const [regularDismissed, setRegularDismissed] = useState(false);
  const finishFirstGameCard = () => {
    markFirstGameCardDone();
    setFirstGameDone(true);
  };
  // Entering a game from the mode row means they have found their own way in. (The daily cards do the same inline.)
  const enterGame = (mode: AppMode) => {
    if (mode !== 'learn' && mode !== 'feed') finishFirstGameCard();
    navigate(mode);
  };
  const homeModel = useHomeCommandCenter(tournament);
  const authenticated = homeModel.identity.kind === 'authenticated';
  const picked = pickFirstGameCard(homeModel, { regularState, guidedCardFinished: firstGameDone, regularDismissed });
  // A signed-in account gets the welcome card in the first-game card's slot (never both); guests keep the device-level card.
  const firstGameCard = authenticated && picked === 'guided' ? null : picked;
  const fritz = homeModel.daily.fritz.data;
  const puzzle = homeModel.daily.puzzle.data;
  const fritzCard = getHomeFritzCardState({
    identity: homeModel.identity,
    status: homeModel.daily.fritz.status,
    stale: homeModel.daily.fritz.stale,
    data: fritz,
    // eslint-disable-next-line react-hooks/purity -- the Pacific day key is read per render so a card left open past midnight never keeps yesterday's answer
    todayPacificKey: getLocalDateKey(),
    guestPlayEnabled: isGuestPlayEnabled(),
  });
  const welcomeUserId = homeModel.identity.userId;
  const welcomeStep = pickWelcomeStep({
    guided: !!onStartGuidedGame,
    guidedDone: regularState === 'offered' || regularState === 'done',
    // The warm-up copy is only true when the server really put this account on the newcomer ramp.
    daily: fritzCard.kind === 'notStarted' && fritz?.newcomerRamp === true,
    dailyDone: fritz?.state === 'completed',
    fritz: !!onStartRegularGame,
  });
  const [welcomeFinished, setWelcomeFinished] = useState(false);
  const showWelcome =
    !welcomeFinished &&
    picked !== 'regular' &&
    shouldShowWelcomeCard(
      authenticated ? welcomeUserId : null,
      // The first-visit modal (parked behind WELCOME_MODAL_VISIBLE) goes first; read per render so the card follows it.
      !!welcomeStep && isNewPlayer(homeModel) && !(WELCOME_MODAL_VISIBLE && !hasSeenWelcome()),
    );
  const finishWelcome = () => {
    if (welcomeUserId) markWelcomeStepDone(welcomeUserId);
    setWelcomeFinished(true);
  };
  const startWelcomeStep = () => {
    finishWelcome();
    finishFirstGameCard();
    if (welcomeStep === 'guided') {
      // Home accepted this player as new: the same positive evidence that arms the first-regular-game framing.
      markFirstRegularGameNew();
      onStartGuidedGame?.();
    } else if (welcomeStep === 'daily') navigate('dailyFritz');
    else onStartRegularGame?.();
  };
  const { completed: fritzCompleted, statusRow: fritzStatusRow, ctaLabel: fritzCtaLabel, resultCopy: fritzResultCopy } = getHomeFritzCardView(fritzCard);
  const puzzleStatus = homeModel.daily.puzzle.status === 'error'
    ? 'unknown'
    : puzzle?.state === 'completed'
      ? 'completed'
      : puzzle?.state === 'started'
        ? 'started'
        : 'none';
  const puzzleScore = puzzle?.score ?? null;
  const summaryData = homeModel.daily.summary.data;
  const currentStreakCount = summaryData?.historyUnavailable ? 0 : summaryData?.currentStreakCount ?? 0;
  const puzzleCompleted = getHomeDailyCardState(homeModel.daily.puzzle.status, puzzle?.state ?? null) === 'completed';
  const puzzleResultCopy = getHomeDailyResultCopy('puzzle');
  const signedOut = homeModel.identity.kind === 'guest';
  // Asking again after a summary that cannot be right. A failed request ends in 'error', which must show Retry, not a skeleton.
  const { status: summaryStatus, stale: summaryStale } = homeModel.daily.summary;
  const recheckingStreak = summaryData?.belowFritzStreak === true && summaryStale && summaryStatus === 'ready';
  const homeLoading = Object.values(homeModel.sourceStatus).some((status) => status === 'loading');

  const themeVars = {
    '--rh-bg': 'var(--home-rh-bg)',
    '--rh-panel': 'var(--home-rh-panel)',
    '--rh-panel-2': 'var(--home-rh-panel-2)',
    '--rh-brass': 'var(--home-rh-brass)',
    '--rh-blue': 'var(--home-rh-blue)',
    '--rh-green': 'var(--home-rh-green)',
    '--rh-violet': 'var(--home-rh-violet)',
    '--rh-cyan': 'var(--home-rh-cyan)',
    '--rh-orange': 'var(--home-rh-orange)',
    '--rh-text': 'var(--home-rh-text)',
    '--rh-muted': 'var(--home-rh-muted)',
  } as CSSProperties;

  return (
    <div
      className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--home-page-bg)] text-[var(--rh-text)] home-page-root today-home"
      style={themeVars}
    >
      <div className="home-bg" aria-hidden="true">
        <div className="home-bg__halo" />
        <div className="home-bg__domino home-bg__domino--tl" />
        <div className="home-bg__domino home-bg__domino--tr" />
        <div className="home-bg__line home-bg__line--1" />
        <div className="home-bg__line home-bg__line--2" />
        <div className="home-bg__line home-bg__line--3" />
        <div className="home-bg__texture" />
      </div>

      <div className="relative mx-auto flex h-full min-h-0 w-full max-w-[1580px] flex-col home-shell">
        <GlobalNav
          onNavigate={navigate}
          onOpenAuth={onOpenAuth}
          onSignOut={onSignOut}
        />

        <main className="relative min-h-0 flex-1 overflow-y-auto px-0 pt-4 home-main desk:pb-5 desk:pt-8">
          <div className="home-heading text-center">
            <h1 className="text-[34px] font-black leading-[0.95] tracking-[-0.04em] text-white desk:text-[64px] desk:leading-[0.9] desk:tracking-[-0.05em]" style={{ textShadow: '0 0 48px rgba(160,200,255,0.13), 0 2px 0 rgba(0,0,0,0.3)' }}>Today&apos;s Race</h1>
            <p className="home-subtitle mt-2 px-4 text-[15px] font-normal text-[color:var(--home-subtitle)] opacity-90 desk:mt-3 desk:px-0 desk:text-[20px]">{signedOut ? HOME_SIGNED_OUT_HERO : 'Two ways to test your strategy. One daily tradition.'}</p>
          </div>

          <div data-signed-out={signedOut || undefined} className="home-daily-grid mt-4 grid grid-cols-1 gap-4 px-4 desk:mt-6 desk:grid-cols-2 desk:gap-5 desk:px-14">
            <section className={`daily-fritz-card-container relative overflow-hidden rounded-[20px] rounded-tl-[5px] px-5 py-5 desk:px-7 desk:py-8${fritzCompleted ? ' daily-card--completed' : ''}`} aria-label={fritzCompleted ? 'Daily Fritz completed results' : 'Daily Fritz'}>
              <div className="home-card-art home-card-art--fritz" aria-hidden="true" />
              <div className="home-card-scrim" aria-hidden="true" />
              <div className="home-card-content relative flex items-center desk:h-full desk:min-h-0">
                <div className="home-card-text flex flex-1 flex-col justify-center">
                  <h2 className="home-card-title text-[27px] font-bold tracking-[-0.05em] text-[color:var(--home-heading-gold)] desk:tracking-[-0.055em]">Daily Fritz</h2>
                  <p className="home-card-description mt-1.5 text-[14px] text-[color:var(--home-heading-muted)] leading-snug desk:mt-3 desk:text-[18px] desk:leading-relaxed">{fritzCompleted ? "Today's result" : 'Best of 3 series. Same deal for everyone.'}</p>
                  {fritzCompleted && (
                    <div className="home-daily-result-summary" aria-label="Daily Fritz result summary">
                      <span className="home-daily-result-badge" role="status">{fritzResultCopy.badge}</span>
                      {fritzCard.kind === 'completedUnranked' && <span>{fritzCard.leaderboard === 'not_ranked_rejected' ? HOME_FRITZ_UNRANKED_COPY : HOME_FRITZ_NOT_ON_LEADERBOARD_COPY}</span>}
                      {fritzCard.kind === 'completedVerified' && fritzCard.rank != null && <span>Placement <strong>#{fritzCard.rank}</strong></span>}
                      {(fritzCard.kind === 'completedVerified' || fritzCard.kind === 'completedUnranked') && fritzCard.streakCredit === 'earned' && fritzCard.streak != null && <span>Fritz streak <strong>{fritzCard.streak}</strong></span>}
                      {fritzResultCopy.outcome && <span className="home-daily-result-outcome" aria-label={`Outcome: ${fritzResultCopy.outcome}`}>{fritzResultCopy.outcome}</span>}
                    </div>
                  )}
                  {!fritzCompleted && fritzCard.kind !== 'signedOut' && <div className="home-card-status-wrap mt-2">
                    <StatusRow
                      status={fritzStatusRow}
                      color="var(--tier-elite)"
                      accentColor="var(--tier-elite)"
                      unknownLabel={homeModel.daily.fritz.errorStatus === 429 ? 'Busy. Wait a moment' : undefined}
                      onRetry={fritzCard.kind === 'unavailable' && homeModel.refreshDailyFritz ? () => { void homeModel.refreshDailyFritz?.(); } : undefined}
                    />
                  </div>}
                  <Button
                    variant="tier-elite"
                    onClick={() => {
                      finishFirstGameCard();
                      navigate('dailyFritz');
                    }}
                    className="home-card-action mt-7"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <span>{fritzCtaLabel}</span>
                    <span style={{ fontSize: 22, lineHeight: 1, color: 'var(--tier-elite)', opacity: 0.9 }}>›</span>
                  </Button>
                  {signedOut && <span className="home-account-hint hidden">Free account saves your streak &amp; rating</span>}
                </div>
              </div>
            </section>

            <section className={`daily-puzzle-card-container relative overflow-hidden rounded-[20px] rounded-tr-[5px] px-5 py-5 desk:px-7 desk:py-8${puzzleCompleted ? ' daily-card--completed' : ''}`} aria-label={puzzleCompleted ? 'Puzzle Rush completed results' : 'Puzzle Rush'}>
              <div className="home-card-art home-card-art--puzzle" aria-hidden="true" />
              <div className="home-card-scrim" aria-hidden="true" />
              <div className="home-card-content relative flex items-center desk:h-full desk:min-h-0">
                <div className="home-card-text flex flex-1 flex-col justify-center">
                  <h2 className="home-card-title text-[27px] font-bold tracking-[-0.05em] text-[var(--tier-standard)] desk:tracking-[-0.055em]">Puzzle Rush</h2>
                  <p className="home-card-description mt-1.5 text-[14px] text-[color:var(--home-heading-muted)] leading-snug desk:mt-3 desk:text-[18px] desk:leading-relaxed">{puzzleCompleted ? "Today's result" : 'Beat the clock. Solve as many as you can.'}</p>
                  {puzzleCompleted && (
                    <div className="home-daily-result-summary" aria-label="Puzzle Rush result summary">
                      <span className="home-daily-result-badge" role="status">{puzzleResultCopy.badge}</span>
                      {puzzleScore != null && <span>Score <strong>{puzzleScore}</strong></span>}
                      {currentStreakCount > 0 && <span>Daily streak <strong>{currentStreakCount}</strong></span>}
                    </div>
                  )}
                  {!puzzleCompleted && !signedOut && <div className="home-card-status-wrap mt-2">
                    <StatusRow
                      status={puzzleStatus === 'completed' ? 'none' : puzzleStatus}
                      color="var(--accent-blue)"
                      accentColor="var(--accent-blue)"
                      onRetry={homeModel.refreshDaily ? () => { void homeModel.refreshDaily?.(); } : undefined}
                    />
                  </div>}
                  <Button
                    variant="tier-standard"
                    onClick={() => {
                      finishFirstGameCard();
                      navigate('puzzleRush');
                    }}
                    className="home-card-action mt-7"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <span>{puzzleCompleted ? 'View Results' : puzzleStatus === 'started' ? 'Continue' : 'Play'}</span>
                    <span style={{ fontSize: 22, lineHeight: 1, color: 'var(--accent-blue)', opacity: 0.9 }}>›</span>
                  </Button>
                </div>
              </div>
            </section>
          </div>

          {signedOut && firstGameCard !== 'guided' && onStartGuidedGame && (
            <div className="rh-guided-entry">
              <Button variant="tier-rookie" onClick={onStartGuidedGame}>
                {HOME_GUIDED_ENTRY_LABEL}
              </Button>
              {onOpenHowToPlay && <HowToPlayLink onOpen={onOpenHowToPlay} />}
            </div>
          )}

          {showWelcome && welcomeStep && (
            <FirstGameCard copy={WELCOME_COPY[welcomeStep]} onStart={startWelcomeStep} onDismiss={finishWelcome} onHowToPlay={welcomeStep === 'guided' ? onOpenHowToPlay : undefined} />
          )}

          {firstGameCard === 'guided' && onStartGuidedGame && (
            <FirstGameCard
              copy={GUIDED_COPY}
              onStart={() => {
                finishFirstGameCard();
                // This card is shown only when Home's new-player check accepted the player: that is the positive evidence
                // that arms the first-regular-game framing. Not for 'Not now', not for Learn, not for any other entry.
                markFirstRegularGameNew();
                onStartGuidedGame();
              }}
              onDismiss={finishFirstGameCard}
              onHowToPlay={onOpenHowToPlay}
            />
          )}
          {firstGameCard === 'regular' && onStartRegularGame && (
            <FirstGameCard
              copy={REGULAR_COPY}
              onStart={() => {
                finishFirstGameCard();
                onStartRegularGame();
              }}
              onDismiss={() => setRegularDismissed(true)}
            />
          )}

          <HomeStreakStrip
            summary={homeModel.daily.summary}
            loading={homeLoading || recheckingStreak}
            onRetry={homeModel.refreshDaily ? () => { void homeModel.refreshDaily?.(); } : undefined}
          />

          <section className="home-mode-tabs mx-14 mt-4 overflow-hidden rounded-[18px] border border-white/[0.06] bg-[rgba(8,11,18,0.98)] shadow-[inset_0_1px_0_rgba(255,255,255,0.03),0_8px_20px_rgba(0,0,0,0.22)]" aria-label="Game modes">
            <div className="flex">
              {tabs.map((tab) => (
                <button
                  key={tab.label}
                  onClick={() => enterGame(tab.mode)}
                  className="group relative flex h-[76px] flex-1 items-center justify-center gap-[13px] border-r border-white/[0.05] last:border-r-0 cursor-pointer transition-all hover:bg-white/[0.025] active:bg-white/[0.04]"
                  type="button"
                  style={{ ['--tab-color' as string]: tab.color } as CSSProperties}
                >
                  <span className="relative z-10 flex-shrink-0" style={{ color: tab.color }}>
                    <TabIcon icon={tab.icon} color={tab.color} size={26} />
                  </span>
                  <span
                    className="relative z-10 text-[19px] font-bold tracking-[-0.01em]"
                    style={{ color: tab.labelColor }}
                  >
                    {tab.label}
                  </span>
                </button>
              ))}
            </div>
          </section>
          {/* Not while auth is still resolving: user is null until getSession returns, which would flash the footer for a signed-in player. */}
          {signedOut && !homeModel.authLoading && <LegalFooter onNavigate={navigate} />}
        </main>
      </div>
    </div>
  );
}
