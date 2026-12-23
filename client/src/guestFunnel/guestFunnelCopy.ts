/**
 * Every string the guest funnel can show, in one table so the copy test can scan all of it.
 * Rules: say what is true now (a practice game is not linked to an account); no strength claims on Daily surfaces
 * (dailyFritzCopy.noStrengthClaims.test.tsx); no numbers, no urgency, nothing implying a practice game is saved.
 */
export const GUEST_FUNNEL_COPY = {
  dailyTryButton: 'Try a practice game first',
  dailyTryNote: "Practice is a game against Fritz. It is not today's set and isn't linked to an account.",
  inviteText:
    "That was practice. It isn't linked to an account, so it won't count toward a streak or the leaderboard. Create an account to play today's Daily Fritz and keep your results.",
  inviteAction: 'Create account',
  rushNote: 'Puzzle Rush runs are checked by the server, so playing needs an account. An account keeps your runs, streak and leaderboard place.',
} as const;
