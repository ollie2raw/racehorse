/**
 * Onboarding funnel events (docs/analytics/onboarding-funnel.md), through the app's one analytics module (lib/analytics, PostHog).
 *
 * Strictly typed allow-list: each event names exactly the coarse properties it may carry, and anything else is dropped at runtime
 * as well. Never an id, email, username, free text, IP or game content. A strict no-op when the flag is off or PostHog is not
 * configured (lib/analytics does nothing without a key; posthog-js itself drops capture once opted out). Fire-and-forget, never
 * throws, and de-duplicated per page session so a StrictMode double mount or a re-render cannot send a step twice.
 */
import { track } from '../lib/analytics';
import { ONBOARDING_FUNNEL_ON } from '../config/onboardingFunnelFeature';

/** No properties at all: unlike Record<never, never>, an excess key is a compile error. */
type NoProps = { [key: string]: never };

export interface FunnelEventProps {
  onb_how_to_play_started: { step_count: number };
  onb_how_to_play_completed: { step_count: number };
  onb_guided_match_tapped: NoProps;
  onb_signup_submitted: { from_guest: boolean };
  onb_signup_completed: { from_guest: boolean; verification_pending: boolean };
}
export type FunnelEvent = keyof FunnelEventProps;

/** Allowed property names per event (must mirror FunnelEventProps; `satisfies` makes drift a compile error). */
const ALLOWED = {
  onb_how_to_play_started: ['step_count'],
  onb_how_to_play_completed: ['step_count'],
  onb_guided_match_tapped: [],
  onb_signup_submitted: ['from_guest'],
  onb_signup_completed: ['from_guest', 'verification_pending'],
} as const satisfies { [E in FunnelEvent]: ReadonlyArray<keyof FunnelEventProps[E]> };

const APP_VERSION = (import.meta.env.VITE_APP_VERSION as string | undefined)?.slice(0, 12) || 'dev';

/** Builds the exact payload sent: allowed keys only, plus the app version. Exported for tests. */
export function funnelPayload<E extends FunnelEvent>(event: E, props: FunnelEventProps[E]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const source = props as Record<string, unknown>;
  for (const key of ALLOWED[event] as readonly string[]) {
    const value = source[key];
    if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
  }
  out.app_version = APP_VERSION;
  return out;
}

const sent = new Set<string>();

export function __resetFunnelForTests(): void {
  sent.clear();
}

export function trackFunnel<E extends FunnelEvent>(
  event: E,
  props: FunnelEventProps[E],
  options: { enabled?: boolean } = {},
): void {
  try {
    if (!(options.enabled ?? ONBOARDING_FUNNEL_ON)) return;
    const payload = funnelPayload(event, props);
    const key = `${event}:${JSON.stringify(payload)}`;
    if (sent.has(key)) return;
    sent.add(key);
    track(event, payload);
  } catch {
    // Analytics never blocks onboarding.
  }
}
