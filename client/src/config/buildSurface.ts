/**
 * Which optional surfaces are COMPILED INTO this build.
 *
 * The runtime flags (`isTournamentsEnabled`, `hidesReviewSurfaces`, the admin gate on the authoring tools) hide entry points, but the code behind
 * them still shipped in the binary: the iOS build carried about 500 kB raw (review, tournaments, authoring tools) that a v1 player cannot reach
 * (docs/CODE_HEALTH_2026-12.md section 3a). These constants are decided at BUILD time from Vite's own replacements (`import.meta.env.MODE`, and the
 * same `VITE_ENABLE_*` variables the runtime flags read), so the bundler sees a literal condition, drops the dead branch and, with it, the dynamic
 * `import()` and the chunk behind it.
 *
 * Use them INSIDE the loader, not around it:
 *
 *   const Screen = retryableLazy(() => (TOURNAMENT_CODE_BUILT ? import('../tournament/TournamentHubScreen') : notBuilt('TournamentHubScreen')));
 *
 * That keeps the component's type unchanged. A branch that was compiled out can only be reached if the runtime flag and this constant disagree
 * (for example a runtime override), and then it fails loudly with an Error that names the missing piece instead of rendering nothing.
 *
 * The web build is unaffected for review and the authoring tools (they are compiled in unless MODE is `ios`); tournaments follow their own
 * build-time flag in every build, exactly as the runtime flag already did.
 */

// Injected by vite.config.ts `define` as literals in every Vite build (website, iOS mode) and in vitest. Under plain Node (the *.behaviorTests.ts
// suites run there through tsx) they are undeclared, and `typeof` on an undeclared identifier is safe, so every switch takes its website default.
// `import.meta.env.X` is NOT used here: it does not exist under plain Node, and a `typeof import.meta.env` guard stopped the bundler folding the
// constants (the iOS bundle silently grew back; scripts/checkIosBundleSurfaces.mjs caught it).
declare const __RH_IOS_BUILD__: boolean | undefined;
declare const __RH_TOURNAMENTS_BUILT__: boolean | undefined;
declare const __RH_REVIEW_ENABLED_IN_APP__: boolean | undefined;

/** The native app bundle (`npm run build:ios`, Vite mode `ios`). */
export const IOS_BUILD: boolean = typeof __RH_IOS_BUILD__ !== 'undefined' && __RH_IOS_BUILD__;

/** The tournament screens exist in this build only when VITE_ENABLE_TOURNAMENTS is exactly "true" (the same rule as isTournamentsEnabled). */
export const TOURNAMENT_CODE_BUILT: boolean = typeof __RH_TOURNAMENTS_BUILT__ !== 'undefined' && __RH_TOURNAMENTS_BUILT__;

/** Guided Match recorder, annotator and source editor: admin authoring tools, available on the website only. */
export const AUTHORING_TOOLS_BUILT: boolean = !IOS_BUILD;

/** The Journey trail: admin-only while it is reworked and OUT of v1 (docs/LAUNCH_V1.md section 1); non-admins already get the coming-soon screen. Website only. */
export const JOURNEY_SCREEN_BUILT: boolean = !IOS_BUILD;

/** Post-game review and saved games: in the website always; in the iOS bundle only if the build says so (the same rule as hidesReviewSurfaces). */
export const REVIEW_CODE_BUILT: boolean = !IOS_BUILD || (typeof __RH_REVIEW_ENABLED_IN_APP__ !== 'undefined' && __RH_REVIEW_ENABLED_IN_APP__);

/** A lazy import that was compiled out of this build. Never expected to run; if it does, the error says which piece is missing. */
export function notBuilt(piece: string): Promise<never> {
  return Promise.reject(new Error(`${piece} is not part of this build.`));
}
