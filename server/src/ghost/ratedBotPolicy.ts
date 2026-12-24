import type { FritzTier } from '@racehorse/game-core';
import { getFritzConfig } from '../ranking/glicko2';

/**
 * Rated Play vs Fritz: bot-policy replay switch, tier mapping, counters and the per-match refusal cap.
 * See docs/design/rated-bot-authority.md. The replay itself lives in rankedDealAuthority.ts.
 */

export type RatedBotPolicyMode = 'off' | 'observe' | 'enforce';

/** Read per call so a changed environment value takes effect without a restart in tests. Anything but the two exact words is off. */
export function ratedBotPolicyMode(): RatedBotPolicyMode {
  const raw = process.env.RATED_BOT_POLICY_REPLAY;
  return raw === 'observe' || raw === 'enforce' ? raw : 'off';
}

/**
 * The official policy tier for a Fritz session. Derived from the Fritz opponent id (the same id that selects the Glicko
 * opponent), never from anything submitted at completion.
 */
export function officialTierForFritzOpponent(opponentUserId: string | null): FritzTier | null {
  if (!opponentUserId) return null;
  const difficulty = getFritzConfig(opponentUserId).difficulty;
  if (difficulty === 'casual') return 'rookie';
  if (difficulty === 'standard') return 'standard';
  if (difficulty === 'hard') return 'elite';
  return 'master';
}

export const RATED_BOT_MAX_REFUSALS_PER_MATCH = 5;
const MAX_TRACKED_MATCHES = 5_000;
const refusals = new Map<string, number>();

export function ratedBotRefusalCount(matchId: string): number {
  return refusals.get(matchId) ?? 0;
}

/** Counts a policy-refused submission for a match (failed replays are not counted). The map is bounded: the oldest entry goes first. */
export function recordRatedBotRefusal(matchId: string): number {
  const next = (refusals.get(matchId) ?? 0) + 1;
  refusals.delete(matchId);
  refusals.set(matchId, next);
  if (refusals.size > MAX_TRACKED_MATCHES) {
    const oldest = refusals.keys().next().value;
    if (oldest !== undefined) refusals.delete(oldest);
  }
  return next;
}

const noTierLogged = new Set<string>();
/** True the first time it is called for a match (bounded), so a skipped check is logged once per match. */
export function markRatedBotNoTierLogged(matchId: string): boolean {
  if (noTierLogged.has(matchId)) return false;
  if (noTierLogged.size >= MAX_TRACKED_MATCHES) noTierLogged.clear();
  noTierLogged.add(matchId);
  return true;
}

export type RatedBotPolicyCounters = {
  checked: number;
  wouldRefuse: number;
  refused: number;
  cappedAfterRefusals: number;
  policyErrors: number;
};
const counters: RatedBotPolicyCounters = { checked: 0, wouldRefuse: 0, refused: 0, cappedAfterRefusals: 0, policyErrors: 0 };

export function bumpRatedBotCounter(name: keyof RatedBotPolicyCounters): void {
  counters[name] += 1;
}
export function getRatedBotPolicyCounters(): Readonly<RatedBotPolicyCounters> {
  return { ...counters };
}
// ── Aggregated observability ──────────────────────────────────────────────────
// Most standalone games differ from the official policy by design, so a log line per game is too noisy. Games are
// counted in process; ONE summary line is emitted per window (time or event count), plus a small sample of per-game
// lines. The window is checked when a game is noted (no timer), so a quiet period emits nothing until the next game.

export const RATED_BOT_SUMMARY_WINDOW_MS = 10 * 60_000;
export const RATED_BOT_SUMMARY_MAX_EVENTS = 200;
export const RATED_BOT_SAMPLE_EVERY = 50;
export const RATED_BOT_MAX_SAMPLES_PER_WINDOW = 5;

type TierWindow = { checked: number; wouldRefuse: number; refused: number; errors: number };
let nowMs: () => number = () => Date.now();
let windowStart: number | null = null;
let windowEvents = 0;
let windowSamples = 0;
let deviatingSeen = 0;
let byTier = new Map<string, TierWindow>();

/** Test seam: inject the clock. */
export function setRatedBotClockForTests(clock: (() => number) | null): void {
  nowMs = clock ?? (() => Date.now());
}

export type RatedBotGameObservation = {
  matchId: string;
  tier: string;
  mode: 'observe' | 'enforce';
  botPlays: number;
  deviations: number;
  errors: number;
  firstDeviationIndex: number | null;
};

/** Emits the summary line for the current window and starts a new one. Returns true when a line was written. */
export function flushRatedBotSummary(): boolean {
  if (windowEvents === 0) return false;
  const tiers: Record<string, TierWindow> = {};
  for (const [tier, w] of byTier) tiers[tier] = { ...w };
  const total = [...byTier.values()].reduce(
    (a, w) => ({
      checked: a.checked + w.checked,
      wouldRefuse: a.wouldRefuse + w.wouldRefuse,
      refused: a.refused + w.refused,
      errors: a.errors + w.errors,
    }),
    { checked: 0, wouldRefuse: 0, refused: 0, errors: 0 },
  );
  console.warn('[rated-bot-policy] summary', {
    windowStart: windowStart === null ? null : new Date(windowStart).toISOString(),
    windowEnd: new Date(nowMs()).toISOString(),
    ...total,
    byTier: tiers,
  });
  windowStart = nowMs();
  windowEvents = 0;
  windowSamples = 0;
  byTier = new Map();
  return true;
}

/** Counts one checked game, samples a per-game line for a few deviating games, and flushes a due window. */
export function noteRatedBotGame(game: RatedBotGameObservation): void {
  const now = nowMs();
  if (windowStart === null) windowStart = now;
  const refused = game.mode === 'enforce' && game.deviations > 0;
  const wouldRefuse = game.mode === 'observe' && game.deviations > 0;
  counters.checked += 1;
  if (refused) counters.refused += 1;
  if (wouldRefuse) counters.wouldRefuse += 1;
  if (game.errors > 0) counters.policyErrors += 1;
  const tier = byTier.get(game.tier) ?? { checked: 0, wouldRefuse: 0, refused: 0, errors: 0 };
  tier.checked += 1;
  if (refused) tier.refused += 1;
  if (wouldRefuse) tier.wouldRefuse += 1;
  if (game.errors > 0) tier.errors += 1;
  byTier.set(game.tier, tier);
  windowEvents += 1;
  if (game.deviations > 0) {
    deviatingSeen += 1;
    if ((deviatingSeen - 1) % RATED_BOT_SAMPLE_EVERY === 0 && windowSamples < RATED_BOT_MAX_SAMPLES_PER_WINDOW) {
      windowSamples += 1;
      console.warn(`[rated-bot-policy] sample ${refused ? 'refused' : 'would-refuse'}`, {
        matchId: game.matchId,
        tier: game.tier,
        botPlays: game.botPlays,
        deviations: game.deviations,
        firstDeviationIndex: game.firstDeviationIndex,
      });
    }
  }
  if (now - (windowStart ?? now) >= RATED_BOT_SUMMARY_WINDOW_MS || windowEvents >= RATED_BOT_SUMMARY_MAX_EVENTS) {
    flushRatedBotSummary();
  }
}

export function resetRatedBotPolicyStateForTests(): void {
  windowStart = null;
  windowEvents = 0;
  windowSamples = 0;
  deviatingSeen = 0;
  byTier = new Map();
  nowMs = () => Date.now();
  refusals.clear();
  counters.checked = 0;
  counters.wouldRefuse = 0;
  counters.refused = 0;
  counters.cappedAfterRefusals = 0;
  counters.policyErrors = 0;
  noTierLogged.clear();
}
