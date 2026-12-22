/**
 * Daily Fritz spoiler-free share card.
 *
 * OFF by default. The build-time flag VITE_DAILY_FRITZ_SHARE_CARD picks the wording: "a", "b" or "c" (the three variants in
 * dailyFritz/shareCard.ts), or "true" for variant "a". Anything else, or unset, keeps today's share text exactly as it is.
 * The flag only changes the text that the existing Share Result button hands to the native share sheet (or copies); nothing is sent to a server.
 */
export type DailyFritzShareCardVariant = 'a' | 'b' | 'c';

export function parseDailyFritzShareCardFlag(value: unknown): DailyFritzShareCardVariant | null {
  if (value === 'a' || value === 'b' || value === 'c') return value;
  if (value === 'true') return 'a';
  return null;
}

export function getDailyFritzShareCardVariant(
  value: unknown = import.meta.env.VITE_DAILY_FRITZ_SHARE_CARD,
): DailyFritzShareCardVariant | null {
  return parseDailyFritzShareCardFlag(value);
}
