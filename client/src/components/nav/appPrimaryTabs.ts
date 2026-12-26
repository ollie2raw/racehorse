import type { AppMode } from '../../types';
import type { PrimaryArea } from '../../presentation/surfacePresentation';
import { isTournamentsEnabled } from '../../config/tournamentsFeature';

export type AppPrimaryTab = {
  label: string;
  shortLabel: string;
  mode: AppMode;
  area: PrimaryArea;
  activeModes: AppMode[];
};

const ALL_PRIMARY_TABS: AppPrimaryTab[] = [
  {
    label: 'Multiplayer',
    area: 'multiplayer',
    shortLabel: 'Multi',
    mode: 'multiplayer',
    activeModes: ['multiplayer'],
  },
  {
    label: 'Single Player',
    area: 'solo',
    shortLabel: 'Solo',
    mode: 'singlePlayerHub',
    activeModes: [
      'singlePlayerHub',
      'journey',
      'botSetup',
      'ghostSetup',
      'dailyFritz',
      'dailyFritzLeaderboard',
    ],
  },
  {
    label: 'Tournament',
    area: 'tournament',
    shortLabel: 'Tourny',
    mode: 'tournament',
    activeModes: ['tournament'],
  },
  {
    label: 'Social',
    area: 'social',
    shortLabel: 'Social',
    mode: 'feed',
    activeModes: ['feed', 'friends', 'leaderboard', 'profile', 'stats', 'ratingHistory', 'games'],
  },
  {
    label: 'Learn',
    area: 'learn',
    shortLabel: 'Learn',
    mode: 'learn',
    activeModes: ['learn', 'noBrainer', 'guidedMatchRecorder', 'guidedMatchAnnotator'],
  },
];

/**
 * While live tournaments are off the Tournament tab is left out everywhere
 * (web and iOS): a "Soon" tab that opens an unavailable screen is a dead end.
 */
export function getAppPrimaryTabs(tournamentsEnabled = isTournamentsEnabled()): AppPrimaryTab[] {
  return tournamentsEnabled ? ALL_PRIMARY_TABS : ALL_PRIMARY_TABS.filter((tab) => tab.mode !== 'tournament');
}

export const APP_PRIMARY_TABS: AppPrimaryTab[] = getAppPrimaryTabs();

/**
 * Nav palette. Idle destinations are neutral; the active top-nav destination takes the accent of
 * the current mode (MODE_NAV_ACCENT, else its area's accent). The Home mode bar shows each
 * destination in its own area accent. One mapping, shared by both bars.
 */
export const NAV_ACTIVE_ACCENT = 'var(--tier-standard)';

/** One accent per primary area (tier tokens, plus the existing teal token for Social). */
export const AREA_ACCENT: Record<PrimaryArea, string> = {
  multiplayer: 'var(--tier-standard)',
  solo: 'var(--tier-master)',
  tournament: 'var(--tier-elite)',
  social: 'var(--accent-teal)',
  learn: 'var(--tier-rookie)',
};

/** Accent of the active top-nav tab: the mode's own accent (Daily Fritz gold, Puzzle Rush blue), else its area's. */
export function getNavAccent(mode: AppMode | undefined, area: PrimaryArea): string {
  return (mode && MODE_NAV_ACCENT[mode]) || AREA_ACCENT[area];
}
export const NAV_IDLE_COLOR = 'var(--text-secondary)';

/**
 * The accent each mode registers once its (lazy) screen mounts (the
 * `activeColor` each screen passes to GlobalNav), used for the brand ring and
 * rating star. The shell uses it before the screen mounts so they never flash
 * the default. The tabs themselves ignore it: see NAV_ACTIVE_ACCENT.
 */
export const MODE_NAV_ACCENT: Partial<Record<AppMode, string>> = {
  singlePlayerHub: 'var(--tier-master)',
  dailyFritz: 'var(--tier-elite)',
  dailyFritzLeaderboard: 'var(--tier-elite)',
  puzzleRush: 'var(--tier-standard)',
};
