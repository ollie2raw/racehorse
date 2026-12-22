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

/**
 * Spoiler-free card (behind VITE_DAILY_FRITZ_SHARE_CARD, off by default). It says only what the player already sees on the result card: the day, who
 * won the set and its score, the point margin, and the rank when the run was ranked. It never contains tiles, hands, per-game scores, game-by-game
 * results, usernames or a streak, and it invents nothing: a part with no data on the card is left out.
 */
export function buildSpoilerFreeShareText(vm: DailyFritzSetOverlayViewModel, variant: DailyFritzShareCardVariant): string {
  const day = vm.shareDate ?? '';
  const won = vm.resultValue === 'Victory';
  const lost = vm.resultValue === 'Defeat';
  const setScore = (vm.setScoreValue ?? '').trim();
  const margin = vm.marginValue && vm.marginValue !== '—' ? vm.marginValue : '';
  const rank = vm.ranked === false ? '' : (vm.rankShort ?? '').trim();
  const outcome = won ? 'Won' : lost ? 'Lost' : '';
  const scorePart = setScore && setScore !== '—' ? ` ${setScore}` : '';

  if (variant === 'b') {
    const bits = [outcome ? `${outcome}${scorePart}` : '', margin ? `margin ${margin}` : '', rank ? `rank ${rank}` : ''].filter(Boolean);
    return [`Daily Fritz${day ? `, ${day}` : ''}`, bits.join(' · '), SITE_DOMAIN].filter(Boolean).join('\n');
  }
  if (variant === 'c') {
    const verdict = won ? `I beat Fritz${scorePart ? ` (${setScore})` : ''}` : lost ? `Fritz beat me${scorePart ? ` (${setScore})` : ''}` : 'I played today’s Daily Fritz';
    const tail = [margin ? `margin ${margin}` : '', rank ? `${rank} on today’s board` : ''].filter(Boolean).join(', ');
    return [`${verdict}${day ? ` on ${day}` : ''}${tail ? `: ${tail}` : ''}.`, `Same set for everyone. ${SITE_DOMAIN}`].join('\n');
  }
  const line = [outcome ? `${outcome} the set${scorePart}` : '', margin ? `margin ${margin}` : '', rank ? `${rank} today` : ''].filter(Boolean).join(' · ');
  return [`Racehorse Daily Fritz${day ? ` · ${day}` : ''}`, line, SITE_DOMAIN].filter(Boolean).join('\n');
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
