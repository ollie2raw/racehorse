/**
 * Guest play funnel (docs/audits/guest-daily-puzzle-funnel-design-2026-12-23.md): a signed-out visitor can try a practice game
 * from the Daily Fritz hub and is invited, honestly, to make an account afterwards.
 *
 * Client only, no server, no session, no data. Off by default; on only when VITE_GUEST_PLAY_FUNNEL is exactly "true" (build-time).
 * It is separate from VITE_ENABLE_GUEST_PLAY (anonymous sessions): that one needs server work, this one does not.
 */
export function parseGuestPlayFunnelFlag(value: unknown): boolean {
  return value === 'true';
}

/**
 * Build-time constant, so a build without the flag drops every guarded branch (and the copy and code behind it) at bundle time.
 * Call sites that gate work use this; `isGuestPlayFunnelEnabled` takes a value, for tests.
 */
export const GUEST_PLAY_FUNNEL_ON: boolean = import.meta.env.VITE_GUEST_PLAY_FUNNEL === 'true';

export function isGuestPlayFunnelEnabled(value: unknown = import.meta.env.VITE_GUEST_PLAY_FUNNEL): boolean {
  return parseGuestPlayFunnelFlag(value);
}
