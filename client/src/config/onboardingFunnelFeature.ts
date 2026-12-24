/**
 * Onboarding funnel events (docs/analytics/onboarding-funnel.md). Off by default: on only when VITE_ONBOARDING_FUNNEL is exactly
 * "true" (build-time). Rollback is the flag off. A build module constant, so an off build folds every guarded call away.
 */
export const ONBOARDING_FUNNEL_ON: boolean = import.meta.env.VITE_ONBOARDING_FUNNEL === 'true';

export function isOnboardingFunnelEnabled(value: unknown = import.meta.env.VITE_ONBOARDING_FUNNEL): boolean {
  return value === 'true';
}
