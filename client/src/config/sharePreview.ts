/**
 * Share preview for Puzzle Rush results.
 *
 * OFF by default. The build-time flag VITE_SHARE_PREVIEW turns it on when it is exactly "true" or "1". Anything else, or unset, keeps the Share
 * button sharing at once. (Daily Fritz shows the preview whenever its own spoiler-free card flag, VITE_DAILY_FRITZ_SHARE_CARD, is on.)
 * Nothing is sent to a server.
 */
export function parseSharePreviewFlag(value: unknown): boolean {
  return value === 'true' || value === '1';
}

export function isSharePreviewEnabled(value: unknown = import.meta.env.VITE_SHARE_PREVIEW): boolean {
  return parseSharePreviewFlag(value);
}
