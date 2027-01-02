/**
 * Bot check on sign-in (Cloudflare Turnstile). Off unless VITE_TURNSTILE_SITE_KEY is set at build time: no key, no script, no request.
 * The site key is public by design; the secret key goes only into Supabase. Owner steps: docs/ops/guest-bot-check.md.
 */
export function captchaSiteKey(value: unknown = import.meta.env.VITE_TURNSTILE_SITE_KEY): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
