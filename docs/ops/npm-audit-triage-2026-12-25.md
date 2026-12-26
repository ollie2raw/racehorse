# npm audit triage (2026-12-25)

Tier A, docs only. No package.json or lockfile is changed here; this is a read-only triage for launch.

Method: `npm audit --package-lock-only --json` against `package-lock.json` and the workspace `package.json` files at origin/main
(`0661faab`), in a scratch folder. Nothing was installed. Reachability reads are by source search and are marked "not verified"
where a runtime check was not done. Advisory IDs are public (GitHub Advisory Database); this file records properties and decisions only.

## Totals

| | critical | high | moderate | total |
|---|---|---|---|---|
| All advisories | 2 | 3 | 14 | 19 |
| Runtime (ships to players) | 0 | 1 | 0 | 1 |
| Dev / build / test only | 2 | 2 | 14 | 18 |

`npm audit --omit=dev` reports exactly one package: `es-toolkit`. Every other entry has `dev: true` in the lockfile
and sits only under devDependencies (client tooling, vitest, eslint, Capacitor CLI, jsdom). The server workspace
lists no vulnerable package of its own and nothing in the list is a server runtime dependency (not verified against the
Render build output; the server `build` is `tsc` and `start` is `node dist/index.js`).

## Advisories

| Package (locked) | Sev | Ships? | Vulnerable range | Fix | Reachable in this app? | Smallest safe action | Launch class |
|---|---|---|---|---|---|---|---|
| es-toolkit 1.49.0 | high | RUNTIME (transitive of `recharts`, client `dependencies`; bundled) | >=1.26.0 <1.53.1 | 1.53.1 | The flaw is in `es-toolkit/compat` `template` only. recharts imports other compat helpers (get, sortBy, range, omit, minBy, maxBy, uniqBy, throttle, sumBy, last); `template` is not imported by recharts or by `client/src` (source search, not verified in the built bundle). Not reachable by inspection. | Lockfile-only bump of es-toolkit inside recharts' existing semver range. | P1 candidate by the book (shipped runtime, under a day); not P0 because no reachable path was found. |
| vite 7.3.7 | critical | dev only (client devDependency; `vite build` output contains none of it) | >=7.0.0 <7.3.8 | 7.3.8 | Only a Vite dev server reachable over a network. `client/vite.config.ts` sets no `server.host`, so the dev server binds loopback by default. Not in the iOS app, the web bundle or Render. | Patch bump within `^7.3.1` (lockfile-only). | P2 |
| cross-spawn 7.0.6 | critical | dev only (via eslint, @ionic/utils-subprocess) | >=7.0.0 <7.1.1 | 7.1.1 | Windows-only argument handling. Developer machines and CI are macOS/Linux (CI OS not verified). Never in a shipped artifact. | Lockfile-only bump within `^7.0.x`. | P2 |
| parse5 8.0.1 | high | dev only (via jsdom, tests) | >=7.0.0 <8.1.1 | 8.1.1 | Test environment parsing fixed local markup. Not shipped. | Lockfile-only bump within jsdom's range. | P2 |
| tar 7.5.22 | high | dev only (via @capacitor/cli) | <=8.0.1 | 8.0.2 or later | Archive extraction in Capacitor CLI during native project tooling on a developer machine, on archives the project fetches itself. Not shipped. | Wait for a Capacitor CLI release that takes the fixed tar, or add an `overrides` entry after a native sync check. | P2 |
| vitest 4.1.10, @vitest/mocker 4.1.10, @vitest/coverage-v8 4.1.10 | moderate | dev only | <=4.1.11 (mocker), chain for the others | 4.1.12 or later | Test runner; applies to a vitest server or mock registration exposed to untrusted input. Local and CI only. | Patch bump within `^4.1.9` (lockfile-only). | P2 |
| minimatch 10.2.6 | moderate | dev only (eslint, typescript-estree, glob) | 7.0.0 - 11.0.7 | 11.0.8 or later | Pattern matching on developer-controlled globs. | Bump when the dependents allow it; otherwise accept. | P2 |
| glob (nested under @capacitor/cli rimraf, 7.2.3 range chain) | moderate | dev only | 9.0.0 - 14.0.5 | per `npm audit` | Developer tooling; no untrusted patterns. | Follows the Capacitor CLI/rimraf upgrade; accept until then. | P2 |
| semver 7.8.5 (several copies) and dependency-cruiser 17.4.3 | moderate | dev only (architecture check, babel, eslint plugins) | semver 7.0.0 - 7.8.5; dependency-cruiser 17.3.1 - 18.7.1 | semver patch; the audit's suggested dependency-cruiser fix is a downgrade to 17.2.0 and is not a real fix | Range parsing of developer-controlled version strings. | Bump semver copies when released; do not downgrade dependency-cruiser. Accept meanwhile. | P2 |
| postcss-selector-parser 7.1.7 (3 copies) | moderate | dev only (stylelint, tailwindcss, postcss-nested) | up to 7.1.7 | 7.1.8 or later | Parses our own CSS at build time. | Lockfile-only bump where in range; accept the rest. | P2 |
| typescript-eslint 8.72.1 family (eslint-plugin, parser, type-utils, typescript-estree, utils) | moderate | dev only (lint) | 6.16.0 - 8.72.2 | 8.72.3 or later | Lint-time only; the chain exists because of the minimatch advisory. | Patch bump within `^8.x` (lockfile-only). | P2 |

Counts check: 2 critical (vite, cross-spawn); 3 high (es-toolkit, parse5, tar); 14 moderate (the three vitest packages,
minimatch, glob, semver, dependency-cruiser, postcss-selector-parser, and the five typescript-eslint packages plus the
`typescript-eslint` meta package).

## Prioritised recommendations

1. **No P0.** No shipped-runtime critical exists. Both criticals are dev-only and not network-exposed in our setup.
2. **P1 candidate (one):** bump `es-toolkit` to 1.53.1 in the lockfile. Shipped to players through the chart library, small, within
   the declared semver range, under a day. The reachable-path check says it is not exploitable today, so the owner may instead
   class it P2; either way it is the only item that touches a shipped bundle.
3. **P2, queue after launch, one batch:** a single lockfile-only refresh of the in-range dev dependencies (vite 7.3.8, cross-spawn, parse5,
   vitest family, typescript-eslint family, postcss-selector-parser, minimatch, semver). Clears most of the 18.
4. **Accept with reason:** `tar` and nested `glob` (Capacitor CLI chain; needs an upstream release or an override tested against `cap sync`),
   and the dependency-cruiser entry (the offered fix is a downgrade).
5. Add `npm audit --omit=dev --audit-level=high` as a non-blocking CI report so the shipped set is watched (this docs PR does not change CI).

## Proposed PR plan

| PR | Content | Tier | Notes |
|---|---|---|---|
| 1 | Lockfile-only: es-toolkit to 1.53.1 | B (client dependency, shipped bundle) | Needs the CI-equivalent build, bundle ratchet numbers, and the rating-history chart e2e spec if one exists. Independent review. |
| 2 | Lockfile-only: in-range dev tooling refresh | A (tooling), reviewed as B because it touches the client lockfile | Run lint (both configs), `tsc -b`, `check:architecture`, full vitest. Post-freeze only if the owner promotes it; otherwise after launch. |
| 3 | Capacitor CLI major or overrides for tar/glob | Tier follows area; native tooling, owner decision | After launch; verify `cap sync` and an iOS Release build. |
| Server | None needed now. Any future server dependency bump is reviewed as C-adjacent (independent review, kill-switch and rollback stated). | C-adjacent | |

## Not verified

- Built bundle contents (whether any es-toolkit `template` code is present); only source and package-level search.
- CI runner OS for the cross-spawn note, and whether any CI step starts a Vite server on a non-loopback interface.
- Exact fixed versions beyond what the registry advisory ranges state; confirm with `npm audit` after each bump.
- Anything after origin/main `0661faab`.
