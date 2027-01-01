import { ModeHomeButton } from '../components/nav/ModeHomeButton';
import { BoneyardStackIcon, GlobalNav } from '../components';
import { Button } from '../components/primitives';
import type { AppMode } from '../types';
import { LegalFooter } from '../legal/LegalFooter';
import {
  DfIconCalendar,
  DfIconFlame,
  DfIconGlobe,
  DfIconLock,
  DfIconStar,
  DfIconSwords,
  DfIconTrophy,
  DfPvfIconCrown,
  DfPvfIconRobotNav,
} from './DailyFritzIcons';
import type { DailyFritzHubViewModel } from './dailyFritzHubViewModel';

export type DailyFritzHubViewProps = {
  hub: DailyFritzHubViewModel;
  heroSrc: string | null;
  hubError: string | null;
  startActionPending: boolean;
  onBack: () => void;
  onNavigate?: (mode: AppMode) => void;
  onOpenAuth: () => void;
  /** Starts a guest session and plays on it. Only used when `hub.guestPlayAvailable`. */
  onStartGuest?: () => void;
  /** Why a guest session could not be started, shown above the button. */
  guestError?: string | null;
  onSignOut?: () => void;
  onSetAction: () => void;
  onOpenLeaderboard: () => void;
  /** Guest play funnel (flag on, signed out): a practice-game entry under the main button. Omitted otherwise, and the hub is unchanged. */
  guestFunnel?: { onTryPractice: () => void; buttonLabel: string; note: string } | null;
};

export function DailyFritzHubView({
  hub,
  heroSrc,
  hubError,
  startActionPending,
  onBack,
  onNavigate,
  onOpenAuth,
  onStartGuest,
  guestError,
  onSignOut,
  onSetAction,
  onOpenLeaderboard,
  guestFunnel = null,
}: DailyFritzHubViewProps) {
  const {
    dateLabel,
    dealLabel,
    formatLabel,
    streakLabel,
    streakCredit,
    winTarget,
    isComplete,
    isStarted,
    primaryCtaLabel,
    games,
    leaderboardSupportLine,
    isAuthenticated,
    guestPlayAvailable,
    setStatusLabel,
    setStakesLabel,
    opponentBadgeLabel,
    resetCountdownLabel,
  } = hub;

  return (
    <div className="df-page">
      <div className="home-bg" aria-hidden="true">
        <div className="home-bg__halo" />
        <div className="home-bg__domino home-bg__domino--tl" />
        <div className="home-bg__domino home-bg__domino--tr" />
        <div className="home-bg__line home-bg__line--1" />
        <div className="home-bg__line home-bg__line--2" />
        <div className="home-bg__line home-bg__line--3" />
        <div className="home-bg__texture" />
      </div>

      <GlobalNav
        currentMode="dailyFritz"
        onNavigate={onNavigate}
        onOpenAuth={onOpenAuth}
        onSignOut={onSignOut}
      />

      <main className="df-shell df-shell--daily-fritz df-shell--daily-fritz-hub">
        <div className="df-layout df-pvf-layout">
          <div className="df-pvf-left-col">
            <button type="button" className="df-back-btn df-pvf-back-btn rh-back-button" data-rh-parent-back onClick={onBack}>
              <span aria-hidden>←</span> Back to Home
            </button>

            <div className="df-pvf-header">
              <ModeHomeButton onHome={onBack} />
              <div className="df-pvf-label">DAILY FRITZ</div>
              <h1 className="df-pvf-title">Daily Fritz</h1>
              <p className="df-pvf-subtitle">Win two games before Fritz. Each game is first to {winTarget}.</p>
            </div>

            <article className="df-pvf-opponent-card" aria-label="Daily Fritz overview">
              {heroSrc ? (
                <img
                  src={heroSrc}
                  className="df-pvf-card-bg-img"
                  alt="Fritz waiting at the domino table"
                  decoding="async"
                  loading="lazy"
                />
              ) : null}
              <div className="df-pvf-card-overlay" aria-hidden />

              <div className="df-pvf-card-content">
                <div className="df-pvf-card-header">
                  <div className="df-pvf-card-eyebrow">TODAY&apos;S OPPONENT</div>
                  <h2 className="df-pvf-card-name">Fritz</h2>
                  <p className="df-pvf-card-description">Same set for everyone.</p>
                </div>

                <div className="df-pvf-card-badges">
                  {/* A rejected set earns no streak credit, so the badge is not shown (matches the Home card). */}
                  {streakCredit !== 'none' ? (
                  <div className="df-pvf-card-badge">
                    <div className="df-pvf-card-badge-header">
                      <DfIconFlame color="var(--tier-elite)" />
                      <span className="df-pvf-card-badge-title">Fritz streak</span>
                    </div>
                    <div className="df-pvf-card-badge-desc">{streakLabel}</div>
                  </div>
                  ) : null}

                  <div className="df-pvf-card-badge">
                    <div className="df-pvf-card-badge-header">
                      <DfIconGlobe color="var(--tier-elite)" />
                      <span className="df-pvf-card-badge-title">Same Deal</span>
                    </div>
                    <div className="df-pvf-card-badge-desc">Every player gets the same hand.</div>
                  </div>

                  <div className="df-pvf-card-badge">
                    <div className="df-pvf-card-badge-header">
                      <DfPvfIconRobotNav color="var(--tier-elite)" />
                      <span className="df-pvf-card-badge-title">{opponentBadgeLabel}</span>
                    </div>
                    <div className="df-pvf-card-badge-desc">
                      {isComplete
                        ? leaderboardSupportLine
                        : isAuthenticated
                          ? 'Fair, consistent, leaderboard eligible.'
                          : guestPlayAvailable
                            ? 'Play now, no account needed.'
                            : 'Sign in to compete.'}
                    </div>
                  </div>
                </div>
              </div>
            </article>
          </div>

          <section className="pvf-control-panel df-pvf-control-panel" aria-label="Today's Set">
            <div className="df-pvf-section">
              <div className="fritz-section-label">1. TODAY&apos;S SET</div>
              <div className="df-pvf-overview-grid" role="list" aria-label="Set details">
                <div className="df-pvf-overview-card" role="listitem">
                  <div className="df-pvf-overview-icon" aria-hidden>
                    <DfIconCalendar />
                  </div>
                  <div className="df-pvf-overview-body">
                    <div className="df-pvf-overview-key">Date</div>
                    <div className="df-pvf-overview-value">
                      <span className="rh-web-only">{dateLabel}</span>
                      <span className="rh-app-only" aria-hidden="true">{hub.dateShortLabel}</span>
                    </div>
                  </div>
                </div>
                <div className="df-pvf-overview-card df-pvf-overview-card--active" role="listitem">
                  <div className="df-pvf-overview-icon" aria-hidden>
                    <DfPvfIconCrown color="var(--tier-elite)" />
                  </div>
                  <div className="df-pvf-overview-body">
                    <div className="df-pvf-overview-key">Deal</div>
                    <div className="df-pvf-overview-value">
                      <span className="rh-web-only">{dealLabel}</span>
                      <span className="rh-app-only" aria-hidden="true">{hub.dealShortLabel}</span>
                    </div>
                  </div>
                </div>
                <div className="df-pvf-overview-card" role="listitem">
                  <div className="df-pvf-overview-icon" aria-hidden>
                    <DfIconSwords />
                  </div>
                  <div className="df-pvf-overview-body">
                    <div className="df-pvf-overview-key">Format</div>
                    <div className="df-pvf-overview-value">{formatLabel}</div>
                  </div>
                </div>
                <div className="df-pvf-overview-card" role="listitem">
                  <div className="df-pvf-overview-icon" aria-hidden>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <div className="df-pvf-overview-body">
                    <div className="df-pvf-overview-key">Resets In</div>
                    <div className="df-pvf-overview-value">{resetCountdownLabel}</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="df-pvf-section">
              <div className="fritz-section-label">2. BEST OF 3</div>
              <div className="df-pvf-progress-grid" role="list" aria-label="Set progress">
                {games.map((game) => (
                  <article
                    key={game.n}
                    role="listitem"
                    className={[
                      'df-pvf-progress-card',
                      'df-game-card',
                      `df-game-card--${game.gameState}`,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <div className="df-pvf-progress-index" aria-hidden>{game.n}</div>
                    <div className="df-pvf-progress-body">
                      <span className="df-pvf-progress-eyebrow">{`GAME ${game.n}`}</span>
                      <h3 className="df-pvf-progress-title">{`Game ${game.n}`}</h3>
                      <p className="df-pvf-progress-status">{game.statusSub}</p>
                      <p className="df-pvf-progress-hint">
                        {game.isDone ? (game.scoreLine ?? 'Complete') : (game.unlockHint ?? `First to ${winTarget}`)}
                      </p>
                      <div className="df-pvf-progress-footer">
                        <span className="df-pvf-progress-meta">
                          {game.isLocked
                            ? 'Locked'
                            : game.isNotNeeded
                              ? 'Not needed'
                              : game.isDone
                                ? 'Complete'
                                : `First to ${winTarget}`}
                        </span>
                        {game.isLocked ? (
                          <span className="df-pvf-progress-lock" aria-hidden>
                            <DfIconLock />
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>

            <div className="df-pvf-section">
              <div className="fritz-section-label">3. SET SUMMARY</div>
              <div className="df-pvf-summary-strip">
                <div className="df-pvf-summary-item">
                  <div className="df-pvf-summary-icon" aria-hidden>
                    <DfPvfIconRobotNav color="var(--tier-elite)" />
                  </div>
                  <div>
                    <div className="df-pvf-summary-value">Fritz</div>
                    <div className="df-pvf-summary-key">Opponent</div>
                  </div>
                </div>
                <div className="df-pvf-summary-divider" aria-hidden />
                <div className="df-pvf-summary-item">
                  <div className="df-pvf-summary-icon" aria-hidden>
                    <BoneyardStackIcon size={22} />
                  </div>
                  <div>
                    <div className="df-pvf-summary-value">First to {winTarget}</div>
                    <div className="df-pvf-summary-key">Scoring</div>
                  </div>
                </div>
                <div className="df-pvf-summary-divider" aria-hidden />
                <div className="df-pvf-summary-item">
                  <div className="df-pvf-summary-icon" aria-hidden>
                    <DfIconTrophy />
                  </div>
                  <div>
                    <div className="df-pvf-summary-value">{setStatusLabel}</div>
                    <div className="df-pvf-summary-key">Status</div>
                  </div>
                </div>
                <div className="df-pvf-summary-divider" aria-hidden />
                <div className="df-pvf-summary-item">
                  <div className="df-pvf-summary-icon" aria-hidden>
                    <DfIconStar />
                  </div>
                  <div>
                    <div className="df-pvf-summary-value">{setStakesLabel}</div>
                    <div className="df-pvf-summary-key">Stakes</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="df-pvf-actions">
              {/* A signed-out visitor's only message is the button below; an alert saying the same thing is noise. */}
              {hubError && isAuthenticated ? (
                <p className="df-hub-error" role="alert">
                  {hubError}
                </p>
              ) : null}
              {guestError ? (
                <p className="df-hub-error" role="alert">
                  {guestError}
                </p>
              ) : null}
              <Button
                variant="tier-elite"
                size="lg"
                type="button"
                className={[
                  'df-start-match-btn',
                  'df-pvf-start-btn',
                  !isComplete && !startActionPending && !isStarted ? 'df-start-match-btn--ready-pulse' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => (isAuthenticated ? void onSetAction() : guestPlayAvailable && onStartGuest ? onStartGuest() : onOpenAuth())}
                disabled={startActionPending}
              >
                {primaryCtaLabel}
                {!isComplete || !isAuthenticated ? <span className="df-start-match-chevron" aria-hidden> ›</span> : null}
              </Button>
              {!isAuthenticated && guestFunnel ? (
                <div className="df-guest-funnel" data-ui="guest-funnel-daily">
                  <Button type="button" variant="outline" size="sm" onClick={guestFunnel.onTryPractice} data-ui="guest-funnel-try">
                    {guestFunnel.buttonLabel}
                  </Button>
                  <p className="df-guest-funnel__note">{guestFunnel.note}</p>
                </div>
              ) : null}
              {/* A finished set already has the leaderboard as its main button. */}
              {isComplete && isAuthenticated ? null : (
                <div className="df-pvf-footer">
                  <Button type="button" variant="ghost" className="df-pvf-leaderboard-link" onClick={() => void onOpenLeaderboard()}>
                    View Leaderboard →
                  </Button>
                </div>
              )}
            </div>
          </section>
          <LegalFooter onNavigate={onNavigate} />
        </div>
      </main>
    </div>
  );
}
