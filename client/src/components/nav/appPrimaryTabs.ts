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
 * One restrained nav palette. Destinations are neutral until active, and the
 * one active destination takes one accent. Gold and blue belong to the Daily
 * Fritz and Puzzle Rush cards, not to the navigation.
 */
export const NAV_ACTIVE_ACCENT = 'var(--tier-standard)';
export const NAV_IDLE_COLOR = 'var(--text-secondary)';

/**
 * The accent each mode registers once its (lazy) screen mounts (the
 * `activeColor` each screen passes to GlobalNav), used for the brand ring and
 * rating star. The shell uses it before the screen mounts so they never flash
 * the default. The tabs themselves ignore it: see NAV_ACTIVE_ACCENT.
 */
export const MODE_NAV_ACCENT: Partial<Record<AppMode, string>> = {
  singlePlayerHub: 'var(--tier-standard)',
  dailyFritz: 'var(--tier-elite)',
  dailyFritzLeaderboard: 'var(--tier-elite)',
  puzzleRush: 'var(--tier-standard)',
};
