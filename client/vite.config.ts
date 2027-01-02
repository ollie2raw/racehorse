import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error — build script module, not part of the app's TS program.
import { resolveAppVersion } from './scripts/appVersion.mjs';
// @ts-expect-error — build script module, not part of the app's TS program.
import { localServerMeta } from './scripts/serverFreshness.mjs';
// @ts-expect-error — build script module, not part of the app's TS program.
import { wideTextPlugin } from './scripts/wideText.mjs';
import { WIDE_SHELL_QUERY } from './config/responsivePolicy.js';

// Unit tests see the same time zone and locale on every machine. The CI runner is UTC with the default (en-US) locale; a developer's laptop is
// not, and a test that formats a time or a number, or compares a local calendar day, passed on one and failed on the other. Set before the
// workers are forked (they inherit it); a value the caller exports (TZ=Pacific/Auckland npx vitest run ...) wins, so a time-zone or locale
// sweep still works. `C` and `en_US` give the same ICU default locale, so this changes nothing on the CI runner.
if (process.env.VITEST) {
  process.env.TZ ??= 'UTC';
  process.env.LC_ALL ??= 'en_US.UTF-8';
}

// Keep the existing wide-screen hero preload. Compact Home uses CSS image-set
// derivatives only when the Home cards render, so other routes fetch no Home art.
// Each hero is preloaded only for the layout that paints it (the Dec 15 look: both heroes are full-bleed on every desktop/tablet width).
const HERO_IMAGES: { pattern: string; media: string }[] = [
  { pattern: 'newHOMEdailyfritz', media: WIDE_SHELL_QUERY },
  { pattern: 'homefinalpuzzle', media: WIDE_SHELL_QUERY },
];

function preloadHeroImagePlugin(): Plugin {
  return {
    name: 'preload-hero-image',
    transformIndexHtml(html, ctx) {
      if (!ctx.bundle) return html;
      const assets = Object.keys(ctx.bundle!);
      const preloads = HERO_IMAGES.flatMap(({ pattern, media }) => {
        const source = assets.find(
          (asset) => asset.includes(pattern) && !asset.includes(`${pattern}-1x`) && !asset.includes(`${pattern}-2x`) && asset.endsWith('.webp'),
        );
        return source
          ? [`<link rel="preload" as="image" type="image/webp" href="/${source}" media="${media}" fetchpriority="high">`]
          : [];
      });
      if (!preloads.length) return html;
      return html.replace('</head>', `  ${preloads.join('\n  ')}\n  </head>`);
    },
  };
}

// Dev-only. Serves the restart-requiring-config fingerprint + checkout identity
// (computed once at startup) so `check:server-fresh` and the Playwright
// globalSetup can abort loudly instead of testing against a stale server.
// See scripts/serverFreshness.mjs and issue #119.
function configFingerprintPlugin(): Plugin {
  return {
    name: 'config-fingerprint',
    apply: 'serve',
    configureServer(server) {
      const body = JSON.stringify(localServerMeta());
      server.middlewares.use('/__server_fingerprint', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(body);
      });
    },
  };
}

// B4 (docs/ops/dev-supabase-project.md §7): the dev server, `vite preview`
// and vitest refuse a production Supabase URL or anon key, so local work runs
// on the dev project. Production builds (`vite build`) are unaffected. Same
// ref list as server/src/platform/env/productionSupabaseGuard.ts. A deliberate
// production run sets RACEHORSE_ALLOW_PRODUCTION_SUPABASE=1.
const PRODUCTION_SUPABASE_REFS = ['fisfadjqllojdzibcdfx'];

function supabaseRef(value: string | undefined): string | null {
  if (!value) return null;
  const host = /^https?:\/\/([^./]+)\.supabase\.co/.exec(value.trim());
  if (host) return host[1];
  try {
    const claims = JSON.parse(Buffer.from(value.split('.')[1] ?? '', 'base64url').toString('utf8')) as { ref?: unknown };
    return typeof claims.ref === 'string' ? claims.ref : null;
  } catch {
    return null;
  }
}

function refuseProductionSupabasePlugin(): Plugin {
  return {
    name: 'refuse-production-supabase',
    apply: 'serve',
    configResolved(config) {
      const allow = process.env.RACEHORSE_ALLOW_PRODUCTION_SUPABASE?.trim().toLowerCase();
      if (allow === '1' || allow === 'true') return;
      const hits = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'].filter((name) => {
        const ref = supabaseRef(config.env[name] ?? process.env[name]);
        return ref !== null && PRODUCTION_SUPABASE_REFS.includes(ref);
      });
      if (hits.length > 0) {
        throw new Error(
          `[client] refusing to serve against the PRODUCTION Supabase project (${hits.join(', ')}). ` +
            'Point client/.env at the dev project (docs/ops/dev-supabase-project.md), ' +
            'or set RACEHORSE_ALLOW_PRODUCTION_SUPABASE=1 if this is deliberate.',
        );
      }
    },
  };
}

// The modules an entry reaches through static imports only (dynamic import() edges are not followed), computed once per build.
let staticEntryModules: Set<string> | null = null;
function isStaticEntryModule(
  id: string,
  getModuleIds: () => IterableIterator<string>,
  getModuleInfo: (id: string) => { isEntry: boolean; importedIds: readonly string[] } | null,
): boolean {
  if (!staticEntryModules) {
    const seen = new Set<string>();
    const queue: string[] = [];
    for (const moduleId of getModuleIds()) if (getModuleInfo(moduleId)?.isEntry) queue.push(moduleId);
    while (queue.length > 0) {
      const next = queue.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      for (const imported of getModuleInfo(next)?.importedIds ?? []) queue.push(imported);
    }
    staticEntryModules = seen;
  }
  return staticEntryModules.has(id);
}

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

const LOCAL_API = 'http://127.0.0.1:3001';
const devApiProxy = {
  target: LOCAL_API,
  changeOrigin: true,
  timeout: 300_000,
  proxyTimeout: 300_000,
} as const;

// Off by default: with the flag unset the entry, the chunks and the output are what they were (src/upright/frame.ts).
function uprightRotateEntryPlugin() {
  return {
    name: 'rh-upright-rotate-entry',
    transformIndexHtml: {
      order: 'pre' as const,
      handler: (html: string) => html.replace('/src/main.tsx', '/src/upright/boot.ts'),
    },
  };
}

export default defineConfig(({ mode }) => {
  // The same VITE_ variables Vite exposes as import.meta.env (files for this mode, then the process environment).
  const viteEnv = loadEnv(mode, path.dirname(fileURLToPath(import.meta.url)), 'VITE_');
  return {
  resolve: {
    alias: {
      '@racehorse/game-core/bot': path.resolve(repoRoot, '../packages/game-core/src/botHeuristics.ts'),
      '@racehorse/game-core/reviewContracts': path.resolve(repoRoot, '../packages/game-core/src/reviewContracts.ts'),
      '@racehorse/game-core/review': path.resolve(repoRoot, '../packages/game-core/src/reviewContracts.ts'),
      // These two are only reachable transitively (via
      // @racehorse/review-engine's own imports, e.g. hiddenPoolEligibility.ts)
      // -- nothing in client/src imports them directly today. Vite's normal
      // app build silently fell through to @racehorse/game-core's built
      // dist/ (via its package.json subpath exports) for these when
      // unaliased, but Vite's separate worker-bundling pass for
      // reviewWorker.ts (new Worker(new URL(...))) resolves aliased deep
      // imports differently and broke without an explicit entry -- surfaced
      // by the B5 UI-wiring PR's production build, not a pre-existing issue.
      '@racehorse/game-core/invariants': path.resolve(repoRoot, '../packages/game-core/src/invariants.ts'),
      '@racehorse/game-core/types': path.resolve(repoRoot, '../packages/game-core/src/types.ts'),
      '@racehorse/game-core': path.resolve(repoRoot, '../packages/game-core/src/index.ts'),
      '@racehorse/match-protocol': path.resolve(repoRoot, '../packages/match-protocol/src/index.ts'),
      '@racehorse/review-engine': path.resolve(repoRoot, '../packages/review-engine/src/index.ts'),
    },
  },
  plugins: [
    react({
      // React Compiler (Phase 5 of the hooks-correctness sweep). Auto-memoizes
      // components/hooks; bails out on anything it can't prove safe. The
      // react-hooks/* lint family (gated at zero in CI) is its safety contract.
      babel: {
        plugins: [['babel-plugin-react-compiler', { target: '19' }]],
      },
    }),
    preloadHeroImagePlugin(),
    viteEnv.VITE_WEB_UPRIGHT_ROTATE === 'true' && mode !== 'ios' ? uprightRotateEntryPlugin() : null,
    configFingerprintPlugin(),
    refuseProductionSupabasePlugin(),
    // null unless RH_WIDE_TEXT=1 (the local pre-dispatch fit check).
    wideTextPlugin(),
  ],
  // Baked in rather than read from the environment at runtime: Vite only
  // exposes VITE_-prefixed variables, so Vercel's VERCEL_GIT_COMMIT_SHA could
  // not reach the client and every Sentry event reported release 'unknown'.
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(resolveAppVersion()),
    // Compile-time build surface (src/config/buildSurface.ts). Injected as globals, not read from import.meta.env there, because those modules also
    // load under plain Node (the *.behaviorTests.ts suites), where import.meta.env does not exist and these globals are simply undeclared.
    __RH_IOS_BUILD__: JSON.stringify(mode === 'ios'),
    __RH_TOURNAMENTS_BUILT__: JSON.stringify(viteEnv.VITE_ENABLE_TOURNAMENTS === 'true'),
    __RH_REVIEW_ENABLED_IN_APP__: JSON.stringify(viteEnv.VITE_ENABLE_REVIEW === 'true'),
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      exclude: ['src/devtools/**', 'src/test/**', '**/*.behaviorTests.ts'],
      thresholds: {
        statements: 35,
        branches: 17,
        functions: 50,
        lines: 38,
      },
    },
  },
  build: {
    sourcemap: true,
    // Disable the modulepreload polyfill inline script — all supported browsers have native
    // <link rel="modulepreload"> support, and removing the polyfill lets us drop unsafe-inline from CSP.
    modulePreload: { polyfill: false },
    rollupOptions: {
      output: {
        manualChunks(id, { getModuleIds, getModuleInfo }) {
          if (id.includes('node_modules')) {
            if (id.includes('recharts')) return 'vendor-charts';
            if (id.includes('/@supabase/')) return 'vendor-supabase';
            if (id.includes('socket.io-client')) return 'vendor-socket';
            if (id.includes('canvas-confetti')) return 'vendor-confetti';
            // Tiny runtime every compiled component imports. Unpinned, Rollup
            // hoisted it into the 'analyzer' manual chunk, so the standard bot
            // path statically imported analyzer just to get it.
            if (id.includes('/react/compiler-runtime')) return 'vendor-react-compiler';
            // The rest of the third-party code the entry needs (React, the router, Sentry, Capacitor). Unpinned, Rollup parked it inside
            // whichever named chunk below touched it first (the bot-engine chunk carried 300 kB of Sentry), so a lazy-only chunk became part
            // of the cold load. Code only lazy screens use is untouched.
            if (isStaticEntryModule(id, getModuleIds, getModuleInfo)) return 'vendor-core';
            return;
          }
          // A module the entry reaches through plain (non-dynamic) imports is loaded on every cold visit whatever chunk it is in. Rollup
          // also adds the shared modules a manual chunk touches (auth, logger, analytics, board geometry) to that chunk, so a named chunk that
          // owns even one such module is statically imported by the entry and the whole chunk (the bot engine, the review analyzer, the guided
          // lessons: about 150 kB gzip together) downloads before first paint. The named groups below are only for code reached
          // through dynamic import().
          // The dynamic-import helper is called by third-party code in vendor-core as well as by app code, so it lives with the vendor code;
          // in app-core the two chunks imported each other.
          if (id.includes('vite/preload-helper')) return 'vendor-core';
          // Rollup also pulls every unassigned static dependency of a manual-chunk module into that chunk, so the entry's own modules are
          // pinned to one chunk here first; otherwise they are swallowed by whichever group below touches them.
          if (/\/src\/(?!main\.tsx$)/.test(id) && isStaticEntryModule(id, getModuleIds, getModuleInfo)) return 'app-core';
          // Review snapshot contracts: captured during play (ReviewSnapshotRecorder)
          // and read by analysis. Same reason as above — keep out of 'analyzer'.
          if (id.includes('/packages/game-core/src/reviewContracts')) return 'review-contracts';
          // Bot match screen — isolate heavy guided / review / analyzer graphs from the entry chunk
          // so BotMatchScreen stays under the CI size budget (behavior unchanged; same eager load).
          if (id.includes('/src/learn/lessonV2')) return 'lesson-v2';
          if (id.includes('/src/modules/guided/')) return 'bot-guided';
          if (id.includes('/src/modules/match/hand-lifecycle/')) return 'bot-hand-lifecycle';
          // Post-game review capture + durable-completion leaves (same eager load).
          // Only the leaf modules the bot path already loads — not all of
          // modules/review/, which also holds review-screen code that imports analyzer.
          if (
            /\/src\/modules\/review\/(reviewCompletionClient|durableReviewCompletionJob|correlateSnapshotsToMoveLog|ReviewSnapshotRecorder|reviewSnapshotStorage|captureReviewSnapshotAtDecision|missingPipEvidence\w*|logReviewWorkerBatchDiagnostics)\./.test(id)
          ) {
            return 'bot-review-capture';
          }
          if (id.includes('/src/training/pivotalReview/')) return 'pivotal-review';
          // Game engine must not live in analyzer — moveAnalyzer imports botEngine for replay oracle.
          if (id.includes('/src/modules/match/runtime/botEngine')) return 'bot-engine';
          // Fritz heuristics shared by play + analysis — keep out of analyzer so bot match does not fetch analysis.
          if (id.includes('/src/modules/fritz/botHeuristics')) return 'bot-heuristics';
          if (id.includes('/src/modules/fritz/fritzConfig')) return 'fritz-config';
          // Move log helpers used during play — isolate from analyzer so bot match does not fetch analysis code.
          if (id.includes('/src/game/moveLogger')) return 'move-logger';
          // Post-move board projection: shared by play (mid-match scrubber) and
          // analysis (moveAnalyzer replay oracle). Keep it with move-logger so the
          // standard bot path never statically pulls the analyzer chunk.
          if (id.includes('/src/modules/replay/reviewBoardState')) return 'move-logger';
          // Review UI is lazy-loaded — keep Board/DominoTile out of the analysis engine chunk.
          if (id.includes('/src/analyzer/GameReviewer')) return 'game-reviewer';
          if (id.includes('/src/analyzer/reviewSidebarCopy')) return 'game-reviewer';
          // Heuristic-classification render wiring (Phase C) -- only ever imported
          // from GameReviewer.tsx, so it belongs in the same lazy chunk, not the
          // separately-chunked 'analyzer' bucket below.
          if (id.includes('/src/analyzer/useMoveHeuristicClassification')) return 'game-reviewer';
          if (id.includes('/src/analyzer/heuristicClassificationToDisplay')) return 'game-reviewer';
          if (id.includes('/src/analyzer/classifyHeuristicResult')) return 'game-reviewer';
          if (id.includes('/src/analyzer/')) return 'analyzer';
        },
      },
    },
  },
  server: {
    strictPort: true,
    proxy: {
      '/api': devApiProxy,
      '/league': devApiProxy,
      '/health': devApiProxy,
    },
    headers: {
      'Content-Security-Policy':
        "script-src 'self' 'unsafe-eval' 'unsafe-inline'; worker-src 'self' blob:;",
    },
  },
};
});
