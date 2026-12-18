/**
 * Golden digests of fixed games: a change to the rules that alters ANY played game must be a deliberate, reviewed change.
 *
 * The property test compares the engine with the independent oracle, so it catches a wrong rule. It cannot catch a rule that changed
 * the same way in both, or a change nobody meant to make that the oracle also accepts. This test pins the actual outcome of 400
 * fixed games (8 variants x 5 policies x 10 seeds, the same generator and the same per-transition oracle check as the property test)
 * to a committed digest, so such a change shows up as a diff a reviewer has to read.
 *
 * A digest covers the whole transcript (every deal, play, draw and pass) and the final state, in canonical JSON. The fixture also
 * keeps a readable summary per game (hands, actions, scores, winner) so a failing diff says what moved.
 *
 * When a rules change is intended, regenerate and review the fixture diff in the same PR:
 *
 *   npm run test:golden:update --workspace @racehorse/game-core        (or: UPDATE_RULES_GOLDEN=1 npx vitest run rulesGolden)
 *
 * Never regenerate to make a red test green without understanding why the games changed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../sha256Hex';
import { canonicalJson, playGame, VARIANTS, type Policy } from './support/engineHarness';

const NAMESPACE = 'rules-golden-v1';
const SEEDS_PER_CELL = 10;
const POLICIES: Policy[] = ['random', 'scoreGreedy', 'doubles', 'branch', 'lowScore'];
const FIXTURE = new URL('./fixtures/rules-golden.json', import.meta.url);

type GoldenEntry = {
  digest: string;
  hands: number;
  actions: number;
  scores: Record<string, number>;
  winner: string | null;
};
type GoldenFile = { namespace: string; games: number; entries: Record<string, GoldenEntry> };

function summarise(seed: string, variantName: string, policy: Policy): GoldenEntry {
  const variant = VARIANTS.find((v) => v.name === variantName)!;
  const run = playGame(seed, variant, policy);
  const final = run.finalState;
  return {
    digest: sha256Hex(canonicalJson({ transcript: run.transcript, final })),
    hands: final.handNumber,
    actions: run.transcript.length,
    scores: Object.fromEntries(final.playerIds.map((id) => [id, final.players[id]!.score])),
    winner: final.winnerId,
  };
}

function allKeys(): Array<{ key: string; seed: string; variant: string; policy: Policy }> {
  const keys: Array<{ key: string; seed: string; variant: string; policy: Policy }> = [];
  for (const variant of VARIANTS) {
    for (const policy of POLICIES) {
      for (let i = 0; i < SEEDS_PER_CELL; i += 1) {
        const seed = `${NAMESPACE}:${variant.name}:${policy}:${i}`;
        keys.push({ key: seed, seed, variant: variant.name, policy });
      }
    }
  }
  return keys;
}

describe('golden digests of fixed games', () => {
  const keys = allKeys();

  it('the corpus is 8 variants x 5 policies x 10 seeds', () => {
    expect(VARIANTS).toHaveLength(8);
    expect(keys).toHaveLength(400);
  });

  it('every fixed game still plays out exactly as committed', () => {
    const actual: Record<string, GoldenEntry> = {};
    for (const k of keys) actual[k.key] = summarise(k.seed, k.variant, k.policy);

    if (process.env.UPDATE_RULES_GOLDEN === '1') {
      const file: GoldenFile = { namespace: NAMESPACE, games: keys.length, entries: actual };
      writeFileSync(FIXTURE, `${JSON.stringify(file, null, 2)}\n`);
      // eslint-disable-next-line no-console
      console.info(`[rules-golden] wrote ${keys.length} games to ${FIXTURE.pathname}`);
      return;
    }

    let committed: GoldenFile;
    try {
      committed = JSON.parse(readFileSync(FIXTURE, 'utf8')) as GoldenFile;
    } catch (error) {
      throw new Error(`rules-golden.json is missing or unreadable (${String(error)}). Generate it with UPDATE_RULES_GOLDEN=1 and review it.`);
    }

    expect(committed.namespace, 'the committed corpus was generated for another seed namespace').toBe(NAMESPACE);
    expect(Object.keys(committed.entries).sort(), 'the committed corpus lists different games than this test plays').toEqual(Object.keys(actual).sort());

    const changed = Object.keys(actual).filter((key) => actual[key]!.digest !== committed.entries[key]!.digest);
    if (changed.length > 0) {
      const lines = changed.slice(0, 8).map((key) => {
        const was = committed.entries[key]!;
        const now = actual[key]!;
        return `  ${key}\n    was: hands=${was.hands} actions=${was.actions} scores=${JSON.stringify(was.scores)} winner=${was.winner}\n    now: hands=${now.hands} actions=${now.actions} scores=${JSON.stringify(now.scores)} winner=${now.winner}`;
      });
      throw new Error(
        `${changed.length} of ${keys.length} golden games changed. A rules change that alters played games must be deliberate:\n${lines.join('\n')}\n` +
          `If this change is intended, run UPDATE_RULES_GOLDEN=1 npx vitest run rulesGolden, read the fixture diff, and say in the PR what changed in play.`,
      );
    }
  }, 120_000);
});
