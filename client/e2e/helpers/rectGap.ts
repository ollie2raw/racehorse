/** Pure geometry and budget arithmetic for the e2e helpers (waitForScreenReady.ts, measureClearance.ts). No Playwright import: unit-tested in scripts/e2eHelpers.test.ts. */

export type Box = { left: number; top: number; width: number; height: number };

/** Standard clearance between two pieces of a screen that must not touch. */
export const DEFAULT_CLEARANCE_PX = 8;

/**
 * Distance between two boxes. Positive: the gap (straight line for boxes separated on one axis, corner distance for diagonal ones).
 * 0: touching. Negative: overlapping, by the smaller of the two penetration depths.
 */
export function rectGap(a: Box, b: Box): number {
  const dx = Math.max(b.left - (a.left + a.width), a.left - (b.left + b.width));
  const dy = Math.max(b.top - (a.top + a.height), a.top - (b.top + b.height));
  if (dx > 0 && dy > 0) return Math.hypot(dx, dy);
  return Math.max(dx, dy);
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The failure message: the measured value, the budget, the viewport and both selectors, so a CI-only miss can be tuned from the log alone. */
export function clearanceMessage(m: { gap: number; budget: number; viewport: { width: number; height: number } | null; a: string; b: string }): string {
  const vp = m.viewport ? `${m.viewport.width}x${m.viewport.height}` : 'unknown viewport';
  return `clearance ${round(m.gap)} px is below the ${m.budget} px budget at ${vp}: "${m.a}" to "${m.b}"`;
}

/**
 * Scales a wait budget for a slow host: x3 on CI (the runner is about 3x slower than a laptop; see the WebKit preflight note in
 * playwright.config.ts), or x E2E_SLOW_FACTOR when that is a positive number.
 */
export function scaledBudget(baseMs: number, env: Record<string, string | undefined> = process.env): number {
  const factor = Number(env.E2E_SLOW_FACTOR);
  if (Number.isFinite(factor) && factor > 0) return Math.round(baseMs * factor);
  return env.CI ? baseMs * 3 : baseMs;
}

/** Number of identical samples at the end of the list (consecutive stable frames). */
export function stableRun(samples: readonly string[]): number {
  let run = 0;
  for (let i = samples.length - 1; i >= 0 && samples[i] === samples[samples.length - 1]; i -= 1) run += 1;
  return run;
}
