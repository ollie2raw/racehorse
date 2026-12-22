/**
 * After an account is deleted, nothing about that player should stay on this device.
 *
 * Removes every key the app owns (our own prefixes: `racehorse`, `rh`, Supabase's `sb-`, the username prompt flag) except the device preferences below,
 * which belong to the phone or browser and not to the account (sound, haptics, speed, camera, bot settings, "welcome seen", the reload guard). A new
 * storage key added later is therefore wiped by default (private by default); a new device preference that is forgotten here is lost on deletion, which is harmless.
 * Session storage is cleared entirely. Never throws: storage can be disabled or full, and this runs right after the account is already gone.
 *
 * Not covered: cookies set by other sites, the browser's HTTP cache, and anything PostHog or Sentry keep on their side
 * (the privacy text says so: docs/audits/account-deletion-trace-2026-12-21.md).
 */
const OWNED = /^(racehorse|rh[_:.]|sb-|username_onboarding_dismissed|last-room|mp_telemetry)/;
const DEVICE_PREFERENCE = /^(racehorse_(game_speed|haptics|muted|board_camera_policy|bot_deal_size|bot_fritz_tier|mobile_visual_identity_v1)|hasSeenWelcome|rh:module-import-recovery)$/;

export function wipeDeviceDataAfterAccountDeletion(
  local: Storage | null = safe(() => window.localStorage),
  session: Storage | null = safe(() => window.sessionStorage),
): void {
  try {
    const doomed: string[] = [];
    for (let i = 0; local && i < local.length; i += 1) {
      const key = local.key(i);
      if (key && OWNED.test(key) && !DEVICE_PREFERENCE.test(key)) doomed.push(key);
    }
    for (const key of doomed) {
      try { local?.removeItem(key); } catch { /* keep going */ }
    }
  } catch { /* storage unavailable */ }
  try { session?.clear(); } catch { /* storage unavailable */ }
}

function safe<T>(read: () => T): T | null {
  try { return read(); } catch { return null; }
}
