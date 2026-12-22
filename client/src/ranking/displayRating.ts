/** The one place the client decides which rating number a player sees (display only; the server owns the maths). */
export const DISPLAY_DEFAULT_RATING = 800;
export const PROVISIONAL_NOTE = 'Provisional: your rating settles after a few rated games';

type Raw = { rating: number | null; peak: number | null; games: number | null; provisional: boolean | null };

/**
 * A never-rated account can still carry the legacy 1,500 seed. It is shown as the 800 start rating
 * everywhere (the server applies the same rule before its first rating write).
 */
export function resolveDisplayRating(raw: Raw): Raw {
  const { rating, peak, games } = raw;
  const legacySeed = games === 0 && rating === 1500 && (peak == null || peak === 0 || peak === 1500);
  return legacySeed ? { ...raw, rating: DISPLAY_DEFAULT_RATING, peak: DISPLAY_DEFAULT_RATING, provisional: true } : raw;
}

export function formatRating(rating: number | null | undefined): string {
  return rating == null || !Number.isFinite(rating) ? '—' : Math.round(rating).toLocaleString();
}
