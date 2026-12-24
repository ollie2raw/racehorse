#!/usr/bin/env node
/**
 * The iOS bundle must not contain the surfaces a v1 player cannot reach, and the website must still have the ones it shows.
 *
 *   node scripts/checkIosBundleSurfaces.mjs [iosAssetsDir] [webAssetsDir]     (defaults: dist-ios/assets, dist/assets)
 *
 * Both directories come from real builds (`vite build --mode ios --outDir dist-ios` and `npm run build`). The surfaces are compiled out by the
 * constants in src/config/buildSurface.ts; this check is what notices if a refactor quietly puts a static import back.
 *
 * It looks at SOURCE MODULES, read from the build's source maps, not at chunk names: a chunk can vanish because its code was merged into another
 * chunk, which proves nothing (usePostGamePivotalReview, useTournamentNow and guidedMatchSourceStorage disappeared as chunks and are still shipped).
 * docs/CODE_HEALTH_2026-12.md section 3a measured about 500 kB raw of hidden code in the iOS binary before the constants existed.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Source modules (path suffixes under client/src) that must NOT be in the iOS build. Each was verified absent at module level. */
export const FORBIDDEN_IN_IOS = [
  'learn/guidedMatch/GuidedMatchRecorderScreen.tsx',
  'learn/guidedMatch/GuidedMatchAnnotatorScreen.tsx',
  'learn/guidedMatch/GuidedMatchSourceEditor.tsx',
  'tournament/TournamentBracketScreen.tsx',
  'tournament/TournamentResultScreen.tsx',
  'tournament/TournamentHistoryRoute.tsx',
  'modules/review/SavedGameReview.tsx',
  'analyzer/GameReviewer.tsx',
  'analyzer/moveAnalyzer.ts',
  'modules/review/applyCalibratedHandAccuracies.ts',
  // Journey trail (admin-only while it is reworked, OUT of v1: docs/LAUNCH_V1.md section 1). Non-admins already get the coming-soon screen.
  'journey/RacehorseJourneyScreen.tsx',
  'journey/lessonHost/JourneyLessonHost.tsx',
];

/** Source modules the website must still have: the review and authoring surfaces it shows, and the tournament hub it renders even when tournaments are off. */
export const REQUIRED_IN_WEB = [
  'learn/guidedMatch/GuidedMatchRecorderScreen.tsx',
  'learn/guidedMatch/GuidedMatchAnnotatorScreen.tsx',
  'learn/guidedMatch/GuidedMatchSourceEditor.tsx',
  'modules/review/SavedGameReview.tsx',
  'analyzer/GameReviewer.tsx',
  'analyzer/moveAnalyzer.ts',
  'tournament/TournamentHubScreen.tsx',
  'journey/RacehorseJourneyScreen.tsx',
];

/** @param {string[]} iosSources @param {string[]} webSources source paths as found in the maps' `sources` */
export function findSurfaceViolations(iosSources, webSources) {
  const has = (sources, suffix) => sources.some((s) => s.endsWith(`/${suffix}`) || s === suffix);
  const problems = [];
  for (const m of FORBIDDEN_IN_IOS) if (has(iosSources, m)) problems.push(`iOS bundle contains src/${m}, which must be compiled out (src/config/buildSurface.ts)`);
  for (const m of REQUIRED_IN_WEB) if (!has(webSources, m)) problems.push(`web bundle lost src/${m}: the website still shows this surface`);
  return problems;
}

/** Every first-party source path listed in the .js.map files of a build's assets directory. */
export function readSources(assetsDir) {
  const out = [];
  for (const file of readdirSync(assetsDir)) {
    if (!file.endsWith('.js.map')) continue;
    const map = JSON.parse(readFileSync(join(assetsDir, file), 'utf8'));
    for (const s of map.sources ?? []) if (!s.includes('node_modules')) out.push(s.split('\\').join('/'));
  }
  return out;
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const iosDir = process.argv[2] ?? join(here, '..', 'dist-ios', 'assets');
  const webDir = process.argv[3] ?? join(here, '..', 'dist', 'assets');
  for (const dir of [iosDir, webDir]) {
    if (!existsSync(dir)) {
      console.error(`ios-bundle-surfaces: ${dir} does not exist; build first (vite build --mode ios --outDir dist-ios, and npm run build)`);
      process.exit(2);
    }
  }
  const iosSources = readSources(iosDir);
  const webSources = readSources(webDir);
  if (iosSources.length === 0 || webSources.length === 0) {
    console.error('ios-bundle-surfaces: no source maps found, so nothing can be checked (the builds must emit .js.map files)');
    process.exit(2);
  }
  const problems = findSurfaceViolations(iosSources, webSources);
  if (problems.length > 0) {
    console.error('ios-bundle-surfaces: FAILED');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`ios-bundle-surfaces: OK (${iosSources.length} iOS modules checked: none of the ${FORBIDDEN_IN_IOS.length} hidden-surface modules; web keeps ${REQUIRED_IN_WEB.length} required)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
