import type { AppMode } from '../../types';
import type { PrimaryArea } from '../../presentation/surfacePresentation';
import { isTournamentsEnabled } from '../../config/tournamentsFeature';
import { hidesComingSoonSurfaces } from '../../config/nativeAppSurface';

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
 * The top nav's tabs: while live tournaments are off the Tournament tab is left out there (the tight landscape header has no room for a
 * fifth tab beside Sign In). The two bottom mode bars list every tab: see BOTTOM_BAR_TABS.
 */
export function getAppPrimaryTabs(tournamentsEnabled = isTournamentsEnabled()): AppPrimaryTab[] {
  return tournamentsEnabled ? ALL_PRIMARY_TABS : ALL_PRIMARY_TABS.filter((tab) => tab.mode !== 'tournament');
}

/**
 * The Tournament tab leaves the two bottom mode bars only in the native app while tournaments are off: the iOS build shows no tab and no entry
 * point (owner ruling 2026-12-27, the existing nativeAppSurface rule). On the web it is always listed, plain (no "Soon" badge or wording); its hub
 * renders a neutral "not running right now" state while tournaments are off (routes/tournamentRoutes.tsx).
 */
export function tournamentTabHidden(tournamentsEnabled = isTournamentsEnabled(), nativeApp = hidesComingSoonSurfaces()): boolean {
  return !tournamentsEnabled && nativeApp;
}

/** The tabs of both bottom mode bars (phone tab bar and Home mode row). */
export function getBottomBarTabs(hideTournament = tournamentTabHidden()): AppPrimaryTab[] {
  return hideTournament ? ALL_PRIMARY_TABS.filter((tab) => tab.mode !== 'tournament') : ALL_PRIMARY_TABS;
}

export const BOTTOM_BAR_TABS: AppPrimaryTab[] = getBottomBarTabs();

export const APP_PRIMARY_TABS: AppPrimaryTab[] = getAppPrimaryTabs();

/**
 * The accent each mode registers once its (lazy) screen mounts (the
 * `activeColor` each screen passes to GlobalNav), used for the brand ring and
 * rating star. The shell uses it before the screen mounts so they never flash
 * the default. It is also the active top-nav tab's accent (see getNavAccent).
 */
export const MODE_NAV_ACCENT: Partial<Record<AppMode, string>> = {
  singlePlayerHub: 'var(--tier-master)',
  dailyFritz: 'var(--tier-elite)',
  dailyFritzLeaderboard: 'var(--tier-elite)',
  puzzleRush: 'var(--tier-standard)',
};

/** One accent per primary area, shared by the top nav, the Home mode row and the phone tab bar (tier tokens, plus teal for Social and orange for Tournament). */
export const AREA_ACCENT: Record<PrimaryArea, string> = {
  multiplayer: 'var(--tier-standard)',
  solo: 'var(--tier-master)',
  tournament: 'var(--accent-orange)',
  social: 'var(--accent-teal)',
  learn: 'var(--tier-rookie)',
};

/** Accent of the active top-nav tab: the mode's own accent (Daily Fritz gold, Puzzle Rush blue), else its area's. */
export function getNavAccent(mode: AppMode | undefined, area: PrimaryArea): string {
  return (mode && MODE_NAV_ACCENT[mode]) || AREA_ACCENT[area];
}
/**
 * Accent of the brand ring and rating star: always the one the active top-nav tab uses, so the three never differ.
 * Screens outside the five primary areas (Home, Settings, legal) have no area accent and keep their own hint.
 */
export function getChromeAccent(mode: AppMode | undefined, area: PrimaryArea | null | undefined, screenHint?: string): string | undefined {
  if (area) return getNavAccent(mode, area);
  return screenHint ?? (mode ? MODE_NAV_ACCENT[mode] : undefined);
}

/** Idle top-nav destinations are neutral; the active one takes the accent of the current mode (getNavAccent). */
export const NAV_IDLE_COLOR = 'var(--text-secondary)';
