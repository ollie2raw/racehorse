import type { DailyFritzSetGameNumber } from './api';

const SET_GAME_NUMBERS: DailyFritzSetGameNumber[] = [1, 2, 3];
const DAILY_FRITZ_LAUNCH_DATE = new Date('2026-04-10');

import { getDailyFritzShareCardVariant, type DailyFritzShareCardVariant } from '../config/dailyFritzShareCard';
import { SITE_DOMAIN } from '../lib/siteUrl';
import type { DailyFritzSetOverlayViewModel } from './setOverlayViewModel';

function calculatePuzzleNumber(runDate: string): number {
  const date = new Date(`${runDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return 1;
  const daysSinceLaunch = Math.floor(
    (date.getTime() - DAILY_FRITZ_LAUNCH_DATE.getTime()) / (1000 * 60 * 60 * 24)
  );
  return Math.max(1, daysSinceLaunch + 1);
}

function buildEmojiGrid(vm: DailyFritzSetOverlayViewModel): string {
  const byNumber = new Map((vm.games ?? []).map((game) => [game.gameNumber, game] as const));
  const emojis = SET_GAME_NUMBERS
    .map((gameNumber) => {
      const game = byNumber.get(gameNumber);
      if (!game) return '⬜';
      const won = game.playerScore > game.fritzScore;
      return won ? '🟩' : '🟥';
    })
    .join('');
  return emojis;
}

/** The only facts a spoiler-free wording may use: what the result card already shows, never tiles, per-game scores, a streak or a name. */
interface ShareFacts {
  day: string;
  won: boolean;
  lost: boolean;
  /** "Won" / "Lost" / "" (unknown). */
  outcome: string;
  /** The set score like "2–1", or "". */
  setScore: string;
  /** " 2–1" (leading space) or "". */
  score: string;
  margin: string;
  /** Ordinal rank like "3rd", or "" when unranked (a warm-up or unverified run). */
  rank: string;
}

const join = (parts: string[], sep: string) => parts.filter(Boolean).join(sep);

/**
 * The wording presets, in one table. The owner picks an id with VITE_DAILY_FRITZ_SHARE_CARD (docs/daily-fritz-share.md); with the flag unset
 * the legacy text in buildShareText is used, so adding a preset here changes nothing by default. Each preset is at most 3 lines and about 150
 * characters, says nothing about tiles, hands, per-game results, skunks, streaks or Fritz's strength, and leaves out any part it has no data for.
 */
export const DAILY_FRITZ_SHARE_WORDINGS: Record<
  DailyFritzShareCardVariant,
  { id: DailyFritzShareCardVariant; label: string; build: (f: ShareFacts) => string }
> = {
  a: {
    id: 'a',
    label: 'Set result, margin and rank',
    build: (f) =>
      join([`Racehorse Daily Fritz${f.day && ` · ${f.day}`}`, join([f.outcome && `${f.outcome} the set${f.score}`, f.margin && `margin ${f.margin}`, f.rank && `${f.rank} today`], ' · '), SITE_DOMAIN], '\n'),
  },
  b: {
    id: 'b',
    label: 'Compact scoreboard line',
    build: (f) =>
      join([`Daily Fritz${f.day && `, ${f.day}`}`, join([f.outcome && f.outcome + f.score, f.margin && `margin ${f.margin}`, f.rank && `rank ${f.rank}`], ' · '), SITE_DOMAIN], '\n'),
  },
  c: {
    id: 'c',
    label: 'Invitation-forward sentence',
    build: (f) => {
      const brackets = f.score && ` (${f.setScore})`;
      const verdict = f.won ? `I beat Fritz${brackets}` : f.lost ? `Fritz beat me${brackets}` : 'I played today’s Daily Fritz';
      const tail = join([f.margin && `margin ${f.margin}`, f.rank && `${f.rank} on today’s board`], ', ');
      return `${verdict}${f.day && ` on ${f.day}`}${tail && `: ${tail}`}.\nSame set for everyone. ${SITE_DOMAIN}`;
    },
  },
};

export const DAILY_FRITZ_SHARE_WORDING_IDS = Object.keys(DAILY_FRITZ_SHARE_WORDINGS) as DailyFritzShareCardVariant[];

/**
 * Spoiler-free card (behind VITE_DAILY_FRITZ_SHARE_CARD, off by default). It says only what the player already sees on the result card: the day, who
 * won the set and its score, the point margin, and the rank when the run was ranked. It never contains tiles, hands, per-game scores, game-by-game
 * results, usernames or a streak, and it invents nothing: a part with no data on the card is left out.
 */
export function buildSpoilerFreeShareText(vm: DailyFritzSetOverlayViewModel, variant: DailyFritzShareCardVariant): string {
  const won = vm.resultValue === 'Victory';
  const lost = vm.resultValue === 'Defeat';
  const setScore = (vm.setScoreValue ?? '').trim();
  const hasScore = setScore !== '' && setScore !== '—';
  return DAILY_FRITZ_SHARE_WORDINGS[variant].build({
    day: vm.shareDate ?? '',
    won,
    lost,
    outcome: won ? 'Won' : lost ? 'Lost' : '',
    setScore: hasScore ? setScore : '',
    score: hasScore ? ` ${setScore}` : '',
    margin: vm.marginValue && vm.marginValue !== '—' ? vm.marginValue : '',
    rank: vm.ranked === false ? '' : (vm.rankShort ?? '').trim(),
  });
}

export function buildShareText(
  vm: DailyFritzSetOverlayViewModel,
  variant: DailyFritzShareCardVariant | null = getDailyFritzShareCardVariant(),
): string {
  if (variant) return buildSpoilerFreeShareText(vm, variant);
  const runDate = vm.shareRunDate ?? '';
  const margin = vm.marginValue ?? '';
  const streak = vm.shareStreak ? `${vm.shareStreak} day Fritz streak` : '';
  const puzzleNumber = calculatePuzzleNumber(runDate);

  const emojiGrid = buildEmojiGrid(vm);
  const statLine = [margin, streak].filter(Boolean).join(' · ');

  return [
    `Racehorse Daily Fritz #${puzzleNumber}`,
    emojiGrid,
    '',
    statLine,
    SITE_DOMAIN,
  ].filter(Boolean).join('\n');
}
