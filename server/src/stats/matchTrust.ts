// Group A stub: models today's behaviour (no trust handling) so the failing-first tests run against it.
export type MatchesTrustMode = 'off' | 'observe' | 'enforce';
export function matchesTrustMode(): MatchesTrustMode { return 'observe'; }
export function competitiveMatchFilter(): string { return ''; }
export function sanitizeSelfReportedMetadata(value: Record<string, unknown>): { clean: Record<string, unknown>; stripped: string[] } {
  return { clean: value, stripped: [] };
}
