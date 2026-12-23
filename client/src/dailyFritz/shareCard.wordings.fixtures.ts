import type { DailyFritzSetOverlayViewModel } from './setOverlayViewModel';

const g = (gameNumber: 1 | 2 | 3, playerScore: number, fritzScore: number, skunk = false) => ({
  gameNumber, value: `${playerScore}–${fritzScore}`, tone: playerScore > fritzScore ? 'win' : 'loss', playerScore, fritzScore, skunk, skunkLabel: skunk ? 'SKUNK' : null,
});
const base = { kind: 'final', shareDate: 'December 22, 2026', shareRunDate: '2026-12-22', ranked: true, shareStreak: 9, tracker: [], skunkBadge: null } as const;

/** Fixture sets for the share wordings: a win, a skunk win, a loss, a warm-up (unranked) set and a sparse card. */
export const SHARE_FIXTURES = {
  win: { ...base, resultValue: 'Victory', setScoreValue: '2–1', marginValue: '+14', rankShort: '3rd', rankValue: '3rd place', games: [g(1, 60, 41), g(2, 35, 60), g(3, 60, 22)] },
  skunk: { ...base, resultValue: 'Victory', setScoreValue: '2–0', marginValue: '+88', rankShort: '1st', rankValue: '1st place', skunkBadge: 'SKUNK', games: [g(1, 63, 11, true), g(2, 60, 20)] },
  loss: { ...base, resultValue: 'Defeat', setScoreValue: '1–2', marginValue: '-9', rankShort: '12th', rankValue: '12th place', shareStreak: 0, games: [g(1, 60, 41), g(2, 35, 60), g(3, 20, 60)] },
  warmup: { ...base, resultValue: 'Victory', setScoreValue: '2–0', marginValue: '+30', ranked: false, rankShort: null, rankValue: null, games: [g(1, 60, 30), g(2, 60, 20)] },
  sparse: { kind: 'final', shareDate: 'December 22, 2026', resultValue: 'Victory', tracker: [] },
} as unknown as Record<'win' | 'skunk' | 'loss' | 'warmup' | 'sparse', DailyFritzSetOverlayViewModel>;
