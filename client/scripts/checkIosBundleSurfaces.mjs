#!/usr/bin/env node
/**
 * The iOS bundle must not contain the surfaces a v1 player cannot reach, and the website must still have the ones it shows.
 *
 *   node scripts/checkIosBundleSurfaces.mjs [iosAssetsDir] [webAssetsDir]     (defaults: dist-ios/assets, dist/assets)
 *
 * Both directories come from real builds: `vite build --mode ios --outDir dist-ios` and `npm run build`. The surfaces are compiled out by the
 * constants in src/config/buildSurface.ts; this check is what notices if a refactor quietly puts a static import back (the chunk reappears).
 * docs/CODE_HEALTH_2026-12.md section 3a measured about 500 kB raw of hidden code in the iOS binary before the constants existed.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Chunks (by name, hash stripped) that must NOT be in the iOS build: tournaments are off everywhere, the rest are website-only. */
export const FORBIDDEN_IN_IOS = [
  'TournamentHubScreen',
  'TournamentBracketScreen',
  'TournamentHistoryRoute',
  'TournamentResultScreen',
  'useTournamentNow',
  'GuidedMatchRecorderScreen',
  'GuidedMatchAnnotatorScreen',
  'GuidedMatchSourceEditor',
  'guidedMatchSourceStorage',
  'SavedGameReview',
  'usePostGamePivotalReview',
  'gameReviewReplayArtifact',
];

/** Chunks the website must still have: the review and authoring surfaces it shows (tournaments are off in the web build as well). */
export const REQUIRED_IN_WEB = ['GuidedMatchRecorderScreen', 'GuidedMatchAnnotatorScreen', 'SavedGameReview', 'usePostGamePivotalReview', 'game-reviewer', 'analyzer'];

/** `index-AbC123xy.js` -> `index`. */
export function chunkName(file) {
  return file.replace(/\.js$/, '').replace(/-[A-Za-z0-9_-]{8}$/, '');
}

/** @param {string[]} iosFiles @param {string[]} webFiles */
export function findSurfaceViolations(iosFiles, webFiles) {
  const ios = new Set(iosFiles.filter((f) => f.endsWith('.js')).map(chunkName));
  const web = new Set(webFiles.filter((f) => f.endsWith('.js')).map(chunkName));
  const problems = [];
  for (const name of FORBIDDEN_IN_IOS) if (ios.has(name)) problems.push(`iOS bundle contains "${name}", which must be compiled out (src/config/buildSurface.ts)`);
  for (const name of REQUIRED_IN_WEB) if (!web.has(name)) problems.push(`web bundle lost "${name}": the website still shows this surface`);
  return problems;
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
  const problems = findSurfaceViolations(readdirSync(iosDir), readdirSync(webDir));
  if (problems.length > 0) {
    console.error('ios-bundle-surfaces: FAILED');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`ios-bundle-surfaces: OK (${readdirSync(iosDir).filter((f) => f.endsWith('.js')).length} iOS chunks; none of the ${FORBIDDEN_IN_IOS.length} hidden-surface chunks; web keeps ${REQUIRED_IN_WEB.length} required)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
