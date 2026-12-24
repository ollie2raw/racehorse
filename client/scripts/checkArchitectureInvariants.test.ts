import { describe, expect, it } from 'vitest';
import {
  ASSET_SPECIFIER,
  candidateBases,
  dependencyCruiserSkipReason,
  findAssetImportsReachableFromEntries,
  findDriftedRatingConstants,
  findLenientDefaultStrictnessOptions,
  findNonIdempotentGameReviewsWrites,
  findNonIdempotentRankedGamesWrites,
  findCrossBoundaryImport,
  findStaleAllowlistEntries,
  CROSS_BOUNDARY_ALLOWLIST,
  findStrayNodeImportInReviewEngine,
  findTrackedBuildArtefacts,
  findUnguardedFloatingImports,
  findUnguardedPublishChallengeCallers,
  isSuspiciousDailyFritzScoreAccess,
  staticImportSpecifiers,
} from './checkArchitectureInvariants.ts';

// INV-13 — Daily Fritz Score Trust. This test proves the hard-fail detection
// path fires on an injected violation (client-supplied score/result read
// from req.body with no verifier reference nearby) without needing to spawn
// the full architecture script or leave a fixture route file in the repo.
describe('INV-13 Daily Fritz Score Trust heuristic', () => {
  it('flags an unverified req.body score read as suspicious', () => {
    const violation = `
      export function recordGame(req, res) {
        const score = req.body.score;
        res.json({ score });
      }
    `;
    expect(isSuspiciousDailyFritzScoreAccess(violation)).toBe(true);
  });

  it('flags an unverified req.body result read as suspicious', () => {
    const violation = `
      export function completeMatch(req, res) {
        return res.json({ result: req.body.result });
      }
    `;
    expect(isSuspiciousDailyFritzScoreAccess(violation)).toBe(true);
  });

  it('does not flag a req.body score read when a verifier is referenced in the file', () => {
    const legitimate = `
      import { verifyDailyFritzScore } from './dailyFritzVerificationGlue.ts';

      export function recordGame(req, res) {
        const score = req.body.score;
        verifyDailyFritzScore(score);
        res.json({ score });
      }
    `;
    expect(isSuspiciousDailyFritzScoreAccess(legitimate)).toBe(false);
  });

  it('does not flag files with no score/result body access at all', () => {
    const unrelated = `
      export function ping(req, res) {
        res.json({ ok: true });
      }
    `;
    expect(isSuspiciousDailyFritzScoreAccess(unrelated)).toBe(false);
  });
});


/**
 * INV-15 — Guarded floating imports.
 *
 * A dynamic import kicked off as a floating promise has nowhere to report a
 * failure, so a failed chunk fetch became an unhandled rejection. That is what
 * the global module-import-recovery handler saw, and it could not tell a
 * telemetry chunk from a chunk the UI needs.
 */
describe('INV-15 guarded floating imports', () => {
  it('flags a void import with no catch', () => {
    const violation = `
      void import('./statsApi').then(({ fetchWeeklyRecap }) => {
        setRecap(fetchWeeklyRecap());
      });
    `;
    expect(findUnguardedFloatingImports(violation)).toEqual(["import('./statsApi')"]);
  });

  it('accepts a void import whose chain ends in a catch', () => {
    const guarded = `
      void import('./statsApi')
        .then(({ fetchWeeklyRecap }) => setRecap(fetchWeeklyRecap()))
        .catch(() => setRecap(null));
    `;
    expect(findUnguardedFloatingImports(guarded)).toEqual([]);
  });

  it('does not credit one statement with a later statement catch', () => {
    const violation = `
      void import('./a').then(useA);
      void import('./b').then(useB).catch(noop);
    `;
    expect(findUnguardedFloatingImports(violation)).toEqual(["import('./a')"]);
  });

  it('ignores an awaited import, which the enclosing try/catch owns', () => {
    const awaited = `
      const mod = await import('web-vitals');
      mod.onCLS(report);
    `;
    expect(findUnguardedFloatingImports(awaited)).toEqual([]);
  });

  it('ignores React.lazy, whose failures reach an ErrorBoundary', () => {
    const lazy = `const Screen = React.lazy(() => import('../screens/SettingsScreen'));`;
    expect(findUnguardedFloatingImports(lazy)).toEqual([]);
  });

  it('finds every violation in a file, not just the first', () => {
    const violation = `
      void import('./a').then(useA);
      void import('./b').then(useB);
    `;
    expect(findUnguardedFloatingImports(violation)).toEqual(["import('./a')", "import('./b')"]);
  });
});


/**
 * INV-16 — Shared rating-constant parity (ENGINEERING_GUARDRAILS.md §2,
 * narrowed to the glicko2 client/server pair). A Fritz rating or default RD
 * bumped on one side and not the other silently diverges the client's rating
 * prediction from the server's authoritative update (the RK-3 drift class).
 */
describe('INV-16 shared rating-constant parity', () => {
  const serverFixture = `
    export const DEFAULT_RD = 200;
    export const FRITZ_RATING = 1700;
    export const FRITZ_RD = 50;
    export const TAU = 0.5;
    export const FRITZ_ELITE_ID = '00000000-0000-0000-0000-000000000001';
  `;

  it('flags a client rating constant whose value drifted from the server', () => {
    const clientDrifted = `
      export const DEFAULT_RD = 200;
      export const FRITZ_RATING = 1800;
      export const FRITZ_RD = 50;
    `;
    expect(findDriftedRatingConstants(clientDrifted, serverFixture)).toEqual([
      { name: 'FRITZ_RATING', client: '1800', server: '1700' },
    ]);
  });

  it('flags a client-only rating constant the server does not declare', () => {
    const clientExtra = `
      export const FRITZ_RD = 50;
      export const FRITZ_APPRENTICE_RATING = 950;
    `;
    expect(findDriftedRatingConstants(clientExtra, serverFixture)).toEqual([
      { name: 'FRITZ_APPRENTICE_RATING', client: '950', server: null },
    ]);
  });

  it('does not flag when every client constant matches the server value', () => {
    const clientClean = `
      export const DEFAULT_RD = 200;
      export const FRITZ_RATING = 1700;
      export const FRITZ_ELITE_ID = '00000000-0000-0000-0000-000000000001';
    `;
    expect(findDriftedRatingConstants(clientClean, serverFixture)).toEqual([]);
  });

  it('does not flag a server-only constant (server is allowed a superset)', () => {
    const clientSubset = `export const FRITZ_RD = 50;`;
    expect(findDriftedRatingConstants(clientSubset, serverFixture)).toEqual([]);
  });
});


/**
 * INV-17 — Idempotent ranked_games writes only (ENGINEERING_GUARDRAILS.md §3).
 * RK-1 / RK-2 were direct `supabaseFetch` POSTs to `ranked_games` bypassing
 * `insertRankedGameIdempotent()`; one was re-runnable by an unrelated later
 * failure in the same call. This catches a third such call site.
 */
describe('INV-17 idempotent ranked_games writes', () => {
  it('flags a direct supabaseFetch POST to ranked_games outside the wrapper', () => {
    const violation = `
      export async function recordDisconnectLoss(input) {
        const rows = await supabaseFetch<Row[]>('/rest/v1/ranked_games', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(payload),
        });
        return rows?.[0] ?? null;
      }
    `;
    expect(findNonIdempotentRankedGamesWrites('server/src/shared/fritzMatchLifecycle.ts', violation)).toHaveLength(1);
  });

  it('does not flag the idempotent wrapper itself', () => {
    const wrapper = `
      const rows = await supabaseFetch<Row[]>('/rest/v1/ranked_games', { method: 'POST', body });
    `;
    expect(
      findNonIdempotentRankedGamesWrites('server/src/ranking/insertRankedGameIdempotent.ts', wrapper),
    ).toEqual([]);
  });

  it('does not flag a GET read of ranked_games', () => {
    const read = `
      const rows = await supabaseFetch('/rest/v1/ranked_games?player_id=eq.' + id + '&select=delta', {
        method: 'GET',
      });
    `;
    expect(findNonIdempotentRankedGamesWrites('server/src/http/routes/ranking.ts', read)).toEqual([]);
  });

  it('does not flag a ranked_games mention that only appears in a comment', () => {
    const prose = `
      // Cascades: friends, ranked_games.player_id, ghost_profiles are handled by FK.
      await supabaseFetch('/auth/v1/admin/users/' + userId, { method: 'DELETE' });
    `;
    expect(findNonIdempotentRankedGamesWrites('server/src/account/routes.ts', prose)).toEqual([]);
  });
});

/**
 * INV-21 — Idempotent game_reviews writes only (E0c, same guarantee as
 * INV-17's ranked_games rule, extended to the new review-persistence table).
 */
describe('INV-21 idempotent game_reviews writes', () => {
  it('flags a direct supabaseFetch POST to game_reviews outside the wrapper', () => {
    const violation = `
      export async function recordReviewDirect(input) {
        const rows = await supabaseFetch<Row[]>('/rest/v1/game_reviews', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(payload),
        });
        return rows?.[0] ?? null;
      }
    `;
    expect(
      findNonIdempotentGameReviewsWrites('server/src/http/routes/someOtherRoute.ts', violation),
    ).toHaveLength(1);
  });

  it('does not flag the idempotent wrapper itself', () => {
    const wrapper = `
      const rows = await supabaseFetch<Row[]>('/rest/v1/game_reviews', { method: 'POST', body });
    `;
    expect(
      findNonIdempotentGameReviewsWrites(
        'server/src/reviewPersistence/insertGameReviewIdempotent.ts',
        wrapper,
      ),
    ).toEqual([]);
  });

  it('does not flag a GET read of game_reviews', () => {
    const read = `
      const rows = await supabaseFetch('/rest/v1/game_reviews?user_id=eq.' + id, {
        method: 'GET',
      });
    `;
    expect(findNonIdempotentGameReviewsWrites('server/src/http/routes/gameReviewsRoute.ts', read)).toEqual(
      [],
    );
  });

  it('does not flag a game_reviews mention that only appears in a comment', () => {
    const prose = `
      // See supabase/migrations/2026-09-17_game_reviews.sql for the RLS policy.
      await supabaseFetch('/auth/v1/admin/users/' + userId, { method: 'DELETE' });
    `;
    expect(findNonIdempotentGameReviewsWrites('server/src/account/routes.ts', prose)).toEqual([]);
  });
});


/**
 * INV-18 — Strict-by-default verifier options (ENGINEERING_GUARDRAILS.md §4).
 * A verifier's `strict*` / `*Continuity` knob must default to true, so an
 * omitted option means strict and leniency is a visible opt-out. RT-2 was a
 * call site that silently omitted the option and inherited leniency.
 */
describe('INV-18 strict-by-default verifier options', () => {
  const spec = [
    { file: 'server/src/ghost/verifier.ts', fn: 'verifyPlayerMoveLog', option: 'strictHandContinuity' },
  ];

  it('accepts a `?? true` strict default', () => {
    const strict = `const strictHandContinuity = options.strictHandContinuity ?? true;`;
    expect(findLenientDefaultStrictnessOptions(strict, spec)).toEqual([]);
  });

  it('accepts a `{ strictHandContinuity = true }` destructure default', () => {
    const strict = `function verify({ strictHandContinuity = true }: Options) {}`;
    expect(findLenientDefaultStrictnessOptions(strict, spec)).toEqual([]);
  });

  it('flags a `?? false` lenient default (the pre-Guardrail-#4 shape)', () => {
    const lenient = `const strictHandContinuity = options.strictHandContinuity ?? false;`;
    expect(findLenientDefaultStrictnessOptions(lenient, spec)).toHaveLength(1);
    expect(findLenientDefaultStrictnessOptions(lenient, spec)[0]).toMatch(/lenient default/);
  });

  it('flags an option that is read with no explicit default at all (implicitly lenient)', () => {
    const implicit = `if (options.strictHandContinuity) { requireExactChain(); }`;
    expect(findLenientDefaultStrictnessOptions(implicit, spec)).toHaveLength(1);
    expect(findLenientDefaultStrictnessOptions(implicit, spec)[0]).toMatch(/no explicit strict default/);
  });

  it('is not fooled by a `{ strictHandContinuity: false }` opt-out in a doc comment', () => {
    const withCommentedOptOut = `
      // A call site that needs legacy behaviour opts out with { strictHandContinuity: false }.
      const strictHandContinuity = options.strictHandContinuity ?? true;
    `;
    expect(findLenientDefaultStrictnessOptions(withCommentedOptOut, spec)).toEqual([]);
  });
});


/**
 * INV-19 — Reuse-first published-challenge writes (ENGINEERING_GUARDRAILS.md §7).
 * DF-STALE-1: a caller that re-derives a Daily Fritz challenge under live version
 * constants and calls publishDailyFritzChallenge hits an identity conflict
 * against the frozen row. Every caller must fetch the existing row first.
 */
describe('INV-19 reuse-first published-challenge writes', () => {
  it('flags a file that calls publishDailyFritzChallenge without referencing the reuse check', () => {
    const violation = `
      import { publishDailyFritzChallenge } from '../stores/dailyFritzPublishedChallengeStore';
      export async function warmup(run) {
        await publishDailyFritzChallenge(buildDailyFritzPublishedChallenge(run));
      }
    `;
    expect(findUnguardedPublishChallengeCallers('server/src/scheduled/newWarmup.ts', violation)).toMatch(
      /never references getDailyFritzPublishedChallenge/,
    );
  });

  it('does not flag a caller that fetches the existing challenge first', () => {
    const guarded = `
      import { getDailyFritzPublishedChallenge, publishDailyFritzChallenge } from '../stores/dailyFritzPublishedChallengeStore';
      export async function start(run) {
        const existing = await getDailyFritzPublishedChallenge(challengeId);
        return existing ?? await publishDailyFritzChallenge(built);
      }
    `;
    expect(findUnguardedPublishChallengeCallers('server/src/http/routes/dailyFritzStartRoute.ts', guarded)).toBeNull();
  });

  it('does not flag the module that defines both functions', () => {
    const store = `
      export async function getDailyFritzPublishedChallenge(id) { /* ... */ }
      export async function publishDailyFritzChallenge(challenge) { /* ... */ }
    `;
    expect(
      findUnguardedPublishChallengeCallers('server/src/http/stores/dailyFritzPublishedChallengeStore.ts', store),
    ).toBeNull();
  });

  it('does not flag a file that never calls publishDailyFritzChallenge', () => {
    const unrelated = `export function helper() { return getDailyFritzPublishedChallenge; }`;
    expect(findUnguardedPublishChallengeCallers('server/src/http/routes/dailyFritzTodayRoute.ts', unrelated)).toBeNull();
  });

  it('does not flag a test file even if it calls publish without the reuse check', () => {
    const testFile = `await publishDailyFritzChallenge(fixture);`;
    expect(findUnguardedPublishChallengeCallers('server/src/scheduled/dailyWarmup.test.ts', testFile)).toBeNull();
  });
});

/**
 * INV-20 — review-engine Node-import boundary (C2a-2 follow-up). Adding
 * `"types": ["node"]` to packages/review-engine/tsconfig.json (so its one
 * devtools script could import node:fs/node:path/node:url) widened Node
 * builtin availability to the whole package, not just devtools/ -- even
 * though review-engine's public API is consumed by the browser client. This
 * pins the boundary the type-checker can no longer express on its own.
 */
describe('INV-20 review-engine Node-import boundary', () => {
  it('flags a non-devtools file that imports a node: builtin', () => {
    const violation = `import { readFileSync } from 'node:fs';\nexport function x() { return readFileSync('x'); }`;
    expect(findStrayNodeImportInReviewEngine('reviewAccuracy.ts', violation)).toMatch(
      /imports a node: builtin outside src\/devtools\//,
    );
  });

  it('flags a violation nested under __tests__, not just top-level files', () => {
    const violation = `import path from 'node:path';\nexport const x = path.join('a', 'b');`;
    expect(findStrayNodeImportInReviewEngine('__tests__/someHelper.test.ts', violation)).toMatch(
      /imports a node: builtin/,
    );
  });

  it('does not flag a devtools file that imports node: builtins', () => {
    const allowed = `import { writeFileSync } from 'node:fs';\nwriteFileSync('x', 'y');`;
    expect(findStrayNodeImportInReviewEngine('devtools/recordSelfPlayCorpus.ts', allowed)).toBeNull();
  });

  it('does not flag a file with no node: import at all', () => {
    const clean = `import { evaluateReviewPosition } from './evaluateReviewPosition';\nexport const x = evaluateReviewPosition;`;
    expect(findStrayNodeImportInReviewEngine('reviewAccuracy.ts', clean)).toBeNull();
  });

  it('does not false-positive on an unrelated string that merely contains "node:"', () => {
    const clean = `export const label = 'node: not an import';`;
    expect(findStrayNodeImportInReviewEngine('reviewAccuracy.ts', clean)).toBeNull();
  });

  it('flags a require()-style node: import too, not just ESM from', () => {
    const violation = `const fs = require('node:fs');`;
    expect(findStrayNodeImportInReviewEngine('reviewAccuracy.ts', violation)).toMatch(
      /imports a node: builtin/,
    );
  });
});


// INV-06b — a worktree that shares node_modules must skip it loudly, and CI must never skip it.
describe('INV-06b local skip', () => {
  const repoRoot = '/work/racehorse';
  it('runs when game-core resolves inside the checkout', () => {
    expect(dependencyCruiserSkipReason({ ci: false, repoRoot, gameCoreDir: '/work/racehorse/packages/game-core' })).toBeNull();
  });
  it('skips, with the reason, when it resolves outside (a shared-node_modules worktree)', () => {
    const reason = dependencyCruiserSkipReason({ ci: false, repoRoot, gameCoreDir: '/work/_shared/packages/game-core' });
    expect(reason).toContain('/work/_shared/packages/game-core');
    expect(reason).toContain('CI runs INV-06b');
  });
  it('never skips in CI, even if game-core resolves outside', () => {
    expect(dependencyCruiserSkipReason({ ci: true, repoRoot, gameCoreDir: '/work/_shared/packages/game-core' })).toBeNull();
  });
  it('does not skip when it cannot tell (it then runs and fails loudly)', () => {
    expect(dependencyCruiserSkipReason({ ci: false, repoRoot, gameCoreDir: null })).toBeNull();
  });
  it('is not fooled by a sibling directory that shares the checkout path as a prefix', () => {
    expect(dependencyCruiserSkipReason({ ci: false, repoRoot, gameCoreDir: '/work/racehorse-other/packages/game-core' })).not.toBeNull();
  });
});

// INV-12 — build artefacts in git (the first commit tracked node_modules; #593 tracked SwiftPM .build files).
describe('INV-12 tracked build artefacts', () => {
  it('flags node_modules, .build, dist, logs and .DS_Store, with the reason', () => {
    const found = findTrackedBuildArtefacts([
      'node_modules/left-pad/index.js',
      'client/ios/App/.build/checkouts/x/Package.swift',
      'client/dist/index.html',
      'client/dist-ios/index.html',
      'server/debug.log',
      'docs/.DS_Store',
      'client/src/App.tsx',
    ]);
    expect(found).toHaveLength(6);
    expect(found[0]).toContain('node_modules');
    expect(found.join('\n')).toContain('SwiftPM .build');
  });
  it('passes ordinary source, including names that merely contain the words', () => {
    expect(findTrackedBuildArtefacts(['client/src/distance.ts', 'docs/build-notes.md', 'client/src/modules/logging.ts', 'packages/game-core/src/engine.ts'])).toEqual([]);
  });
});

// INV-22 — plain-Node behaviour tests must not reach assets (#587: a socket hook imported a banner that imported its .css).
describe('INV-22 plain-Node behaviour tests reach no assets', () => {
  const files: Record<string, string> = {
    '/s/x.behaviorTests.ts': "import { useRoomSocketSync } from './useRoomSocketSync';\nimport type { Thing } from './banner.css';\n",
    '/s/useRoomSocketSync.ts': "import { Banner } from './Banner';\nexport const x = 1;\n",
    '/s/Banner.ts': "import './OpponentDisconnectBanner.css';\nexport const Banner = 1;\n",
    '/s/clean.behaviorTests.ts': "import { add } from './math';\n",
    '/s/math.ts': "export const add = (a: number, b: number) => a + b;\nexport type { T } from './types.css';\n",
  };
  const read = (f: string) => files[f] ?? null;
  const resolve = (from: string, spec: string) => {
    const base = from.slice(0, from.lastIndexOf('/')) + '/' + spec.replace(/^\.\//, '');
    return [base, base + '.ts'].find((c) => c in files) ?? null;
  };

  it('finds the #587 shape: entry -> hook -> banner -> css, and prints the chain', () => {
    const reaches = findAssetImportsReachableFromEntries(['/s/x.behaviorTests.ts'], read, resolve);
    expect(reaches).toHaveLength(1);
    expect(reaches[0]!.asset).toBe('./OpponentDisconnectBanner.css');
    expect(reaches[0]!.chain).toEqual(['/s/x.behaviorTests.ts', '/s/useRoomSocketSync.ts', '/s/Banner.ts', './OpponentDisconnectBanner.css']);
  });

  it('ignores type-only imports and type re-exports, which are erased before Node sees them', () => {
    expect(findAssetImportsReachableFromEntries(['/s/clean.behaviorTests.ts'], read, resolve)).toEqual([]);
    expect(staticImportSpecifiers("import type { A } from './a.css';\nexport type { B } from './b.css';")).toEqual([]);
  });

  it('sees value imports, side-effect imports and re-exports', () => {
    expect(staticImportSpecifiers("import a from './a';\nimport './s.css';\nexport * from './c';\nexport { d } from './d';")).toEqual(['./a', './s.css', './c', './d']);
  });

  it('knows the asset extensions Node cannot load', () => {
    for (const spec of ['./a.css', './a.scss', './logo.svg', './a.png', './font.woff2', './a.css?inline']) expect(ASSET_SPECIFIER.test(spec)).toBe(true);
    for (const spec of ['./a.ts', './cssHelper', './svgPath', 'react']) expect(ASSET_SPECIFIER.test(spec)).toBe(false);
  });
});

describe('INV-22 specifier extraction edge cases (found by review)', () => {
  it('sees every import when several share a line, and imports written without spaces', () => {
    expect(staticImportSpecifiers("import a from './a'; import './b.css';")).toEqual(['./a', './b.css']);
    expect(staticImportSpecifiers("import './b.css';import './c.css'")).toEqual(['./b.css', './c.css']);
    expect(staticImportSpecifiers("import{a}from'./a.css'")).toEqual(['./a.css']);
    expect(staticImportSpecifiers("import def, { a as b } from './d';\nimport * as ns from './n';\nexport * as e from './e';")).toEqual(['./d', './n', './e']);
  });

  it('ignores imports that sit in block comments or whole-line comments', () => {
    expect(staticImportSpecifiers("/*\nimport './x.css';\n*/\n// import './y.css';\nimport './z';")).toEqual(['./z']);
  });

  it('does not mistake an identifier that starts with import for an import', () => {
    expect(staticImportSpecifiers("const importantThing = 'x.css';\nimportant('./a.css');")).toEqual([]);
  });

  it('maps a .js specifier to the .ts file it means', () => {
    expect(candidateBases('/s/x.js')).toEqual(['/s/x.js', '/s/x']);
    expect(candidateBases('/s/x')).toEqual(['/s/x']);
  });
});

describe('INV-12 more build output', () => {
  it('flags coverage, playwright-report and test-results directories', () => {
    expect(findTrackedBuildArtefacts(['client/coverage/index.html', 'client/playwright-report/index.html', 'client/test-results/a/trace.zip'])).toHaveLength(3);
  });
});

// INV-23 — client, server and shared packages do not import each other's source at runtime.
describe('INV-23 cross-boundary runtime imports', () => {
  it('flags a server file that imports client source (value import)', () => {
    const v = findCrossBoundaryImport('server/src/rooms.ts', "import { x } from '../../client/src/game/x';");
    expect(v).toMatch(/server\/src\/rooms.ts imports client\//);
  });
  it('flags dynamic import and require of client source from the server', () => {
    expect(findCrossBoundaryImport('server/src/a.ts', "const m = await import('../../client/src/a');")).not.toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "const m = require('../../client/src/a');")).not.toBeNull();
  });
  it('flags a client file that imports server source', () => {
    expect(findCrossBoundaryImport('client/src/api.ts', "import { y } from '../../server/src/y';")).toMatch(/imports server\//);
  });
  it('flags a shared package that imports app source', () => {
    expect(findCrossBoundaryImport('packages/game-core/src/a.ts', "export * from '../../client/src/a';")).toMatch(/imports client\//);
  });
  it('ignores type-only imports (erased), comments and unrelated paths', () => {
    expect(findCrossBoundaryImport('server/src/a.ts', "import type { T } from '../../client/src/t';")).toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "// import { x } from '../../client/src/x';")).toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "import { z } from './clientCache';")).toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "import { g } from '@racehorse/game-core';")).toBeNull();
  });
  it('treats inline-type-only brace imports and type-position imports as erased (not flagged)', () => {
    expect(findCrossBoundaryImport('server/src/a.ts', "import { type A, type B } from '../../client/src/t';")).toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "export { type A } from '../../client/src/t';")).toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "type T = import('../../client/src/t').Y;")).toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "let v: typeof import('../../client/src/t');")).toBeNull();
  });
  it('still flags a brace import with any value member, and a dynamic import used as a call', () => {
    expect(findCrossBoundaryImport('server/src/a.ts', "import { type A, b } from '../../client/src/t';")).not.toBeNull();
    expect(findCrossBoundaryImport('server/src/a.ts', "import('../../client/src/t').then((m) => m);")).not.toBeNull();
  });
  it('flags bare client/ and server/ alias specifiers', () => {
    expect(findCrossBoundaryImport('server/src/a.ts', "import { x } from 'client/src/x';")).not.toBeNull();
    expect(findCrossBoundaryImport('client/src/a.ts', "import { x } from 'server/src/x';")).not.toBeNull();
  });
  it('does not exempt test-support helpers (pinned: they are non-test source)', () => {
    expect(findCrossBoundaryImport('server/src/testing/helper.ts', "import { x } from '../../../client/src/x';")).not.toBeNull();
  });
  it('reports an allowlist entry whose file is gone as stale', () => {
    const list = { 'a/exists.ts': {}, 'a/gone.ts': {} };
    expect(findStaleAllowlistEntries(list, (f) => f === 'a/exists.ts')).toEqual(['a/gone.ts']);
    expect(findStaleAllowlistEntries(list, () => true)).toEqual([]);
  });
  it('exempts test files and allowlisted files only', () => {
    const src = "import { x } from '../../client/src/x';";
    expect(findCrossBoundaryImport('server/src/a.test.ts', src)).toBeNull();
    expect(findCrossBoundaryImport('client/src/a.behaviorTests.ts', "import { y } from '../../server/src/y';")).toBeNull();
    const [first] = Object.keys(CROSS_BOUNDARY_ALLOWLIST);
    expect(findCrossBoundaryImport(first!, src)).toBeNull();
  });
  it('every allowlist entry states a reason and a removal plan', () => {
    for (const entry of Object.values(CROSS_BOUNDARY_ALLOWLIST)) {
      expect(entry.reason.length).toBeGreaterThan(10);
      expect(entry.removal.length).toBeGreaterThan(10);
    }
  });
});
