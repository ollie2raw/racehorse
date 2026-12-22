/**
 * The rating window the server applies to a queued player, by time waited. Mirror of `ratingWindowMsAt` in server/src/matchmaking/pairing.ts
 * (a test compares the two at every boundary): change both together.
 */
export const SEARCH_BAND_SCHEDULE = [
  { fromMs: 0, range: '±150', when: '0–15s' },
  { fromMs: 15_000, range: '±300', when: '15–30s' },
  { fromMs: 30_000, range: '±500', when: '30–60s' },
  { fromMs: 60_000, range: 'Any', when: '60s+' },
] as const;

export function searchBandIndex(elapsedMs: number): number {
  let index = 0;
  SEARCH_BAND_SCHEDULE.forEach((band, i) => {
    if (elapsedMs >= band.fromMs) index = i;
  });
  return index;
}
