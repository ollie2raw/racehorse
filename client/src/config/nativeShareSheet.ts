/**
 * Native iOS share sheet through Capacitor (`@capacitor/share`).
 *
 * OFF by default. The build-time flag VITE_NATIVE_SHARE_SHEET turns it on when it is exactly "true" or "1". Anything else, or unset, keeps the
 * existing Web Share / copy behaviour. Even when on, it only acts on a native Capacitor platform; the web build is unchanged. It hands the plugin
 * the text the share card already built; no permission prompt, no new data, nothing is sent to a server.
 */
export function parseNativeShareSheetFlag(value: unknown): boolean {
  return value === 'true' || value === '1';
}

export function isNativeShareSheetEnabled(value: unknown = import.meta.env.VITE_NATIVE_SHARE_SHEET): boolean {
  return parseNativeShareSheetFlag(value);
}
