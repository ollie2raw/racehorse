/**
 * Post-game review and the saved-games page are hidden in the iOS app unless the build says otherwise
 * (`VITE_ENABLE_REVIEW=true` in .env.ios). Hidden is the default: whether review works depends on server flags the owner
 * controls, and a review button that answers "unavailable" is a Guideline 2.1 risk. The website is unchanged. This only hides
 * the entry points; the review service itself is untouched.
 *
 * Deliberately does not import @capacitor/core: the review policy is bundled in a lazy chunk, and importing Capacitor here
 * pulled it into that chunk. Capacitor sets `window.Capacitor` before the app boots, which is what
 * `Capacitor.isNativePlatform()` itself reads.
 */
function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() === true;
}

export function hidesReviewSurfaces(
  isNativeApp: boolean = isNativeShell(),
  enableFlag: unknown = import.meta.env.VITE_ENABLE_REVIEW,
): boolean {
  return isNativeApp && enableFlag !== 'true';
}
