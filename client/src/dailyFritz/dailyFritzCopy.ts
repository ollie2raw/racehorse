/** One string for "this finished set is not on the leaderboard", shared by the Fritz hub and the Home Daily Fritz card. */
export const DAILY_FRITZ_UNRANKED_COPY = 'Saved locally — not ranked';

/** Finished set that earns streak credit but is not on the leaderboard (pending or legacy verification). Not a claim about the streak. */
export const DAILY_FRITZ_NOT_ON_LEADERBOARD_COPY = 'Not on leaderboard';

/** A result played as a guest never counts for a streak or a board, also after sign-up (docs/ops/guest-origin.md). */
export const DAILY_FRITZ_GUEST_HUB_COPY = 'Guest results do not count toward a streak or the leaderboard';
export const DAILY_FRITZ_GUEST_CARD_NOTE = 'Guest result: it does not count toward a streak or the leaderboard.';
export const DAILY_FRITZ_GUEST_SAVE_PROMPT = 'Guest results never count toward a streak or the leaderboard, even after you sign up. Create an account to keep your games.';

export type DailyFritzLeaderboardStanding = 'ranked' | 'not_ranked_rejected' | 'not_on_leaderboard';
export type DailyFritzStreakCredit = 'earned' | 'none' | 'unknown';

/**
 * Leaderboard status and streak credit are separate concerns. A rejected run is neither ranked nor streak-credited;
 * pending/legacy/other unranked runs still count toward the streak (server rule), so only the leaderboard line changes.
 */
export function classifyFinishedFritzSet(input: { rank: number | null; verificationStatus: string | null | undefined }): {
  leaderboard: DailyFritzLeaderboardStanding;
  rejected: boolean;
} {
  if (input.rank != null) return { leaderboard: 'ranked', rejected: false };
  if (input.verificationStatus === 'rejected') return { leaderboard: 'not_ranked_rejected', rejected: true };
  if (input.verificationStatus === 'verified') return { leaderboard: 'ranked', rejected: false };
  return { leaderboard: 'not_on_leaderboard', rejected: false };
}
