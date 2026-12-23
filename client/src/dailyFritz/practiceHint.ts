/** Shown after Classic Daily Fritz losses — routes users to practice, not a forced mode switch. */
export const DAILY_FRITZ_CLASSIC_PRACTICE_HINT =
  'Want more practice? Try Play vs Fritz.';

export function playerLostDailyFritzGame(playerScore: number, fritzScore: number): boolean {
  return Number(playerScore) < Number(fritzScore);
}
