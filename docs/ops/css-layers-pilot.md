# CSS cascade layers pilot

Roadmap item L10 (docs/ops/engineering-roadmap-2026-12-23.md). One surface, the `StatValue` primitive, is moved into a native CSS cascade layer to prove
the mechanism without changing any computed style. Rollback is a revert of this PR.

## Layer order

Declared once, in `client/src/styles/layers.css`, which is the first import of `client/src/main.tsx`:

```css
@layer rh-tokens, rh-base, rh-components, rh-screens, rh-native, rh-overrides;
```

Lowest priority first. A rule outside every layer ("unlayered") beats every layered rule regardless of specificity or source order. Among layers, the later
one in this list wins. `!important` reverses the layer order; it is banned anyway.

**Deviation from the requested names.** The plain names `base` and `components` cannot be used: Tailwind v3 (`@tailwind base/components/utilities` in
`index.css`, run by PostCSS on every stylesheet) throws "`@layer components` is used but no matching `@tailwind components` directive is present" on any
`@layer base { }` or `@layer components { }` block (checked by running the project's PostCSS config over each form). The `rh-` prefix passes through untouched,
including the bare order statement. All six names are prefixed for consistency.

## What goes where (target state; only `rh-components` is used by the pilot)

| Layer | Content |
| --- | --- |
| `rh-tokens` | reserved. `tokens.css` `:root` stays unlayered for now (custom properties do not compete by layer, and the PostCSS global-data plugin reads that file) |
| `rh-base` | element resets and legacy global rules (later, once proven) |
| `rh-components` | shared primitives: `components/primitives/*.css`. Pilot: `StatValue.css` only |
| `rh-screens` | per-screen stylesheets |
| `rh-native` | `.rh-native` and landscape adaptations |
| `rh-overrides` | deliberate cross-feature overrides, replacing `!important` |

How a stylesheet joins a layer: wrap the whole file in `@layer <name> { ... }`. Do not declare layer order anywhere else (the first mention of a name fixes its
position, so a second declaration in the wrong place would silently reorder things). Do not nest a layer inside `@media`/`@supports` in the layered
files (the equivalence harness refuses it); put the `@media` inside the layer block.

**The rule that makes a move safe.** Moving a file into a layer changes the result for an element only if an unlayered rule from another file matches
the same element and sets the same property, because the layered rule now loses to it. Before moving a surface: list the unlayered rules that match its
elements and set the same properties, then run `client/e2e/css-layers-pilot.spec.ts`-style equivalence on it. Where the unlayered rule already won (higher
specificity or later), nothing changes; where the layered rule used to win, the move changes the page and the spec fails.

## Pilot surface and proof

`StatValue` (850 bytes, rendered by `SeriesStrip`). The only other stylesheets that name its classes are `SeriesStrip.css` and `dossierRecord.css`
(`.rh-series .rh-stat*`, `.rh-native .rh-series .rh-stat .rh-stat__label`), both of higher specificity, so they won before and still win.

`client/e2e/css-layers-pilot.spec.ts` (dev server of the checkout, no game server needed):

1. the order statement is the first rule of the first stylesheet, appears once, and only `.rh-stat*` selectors are layered;
2. computed-style equivalence: 5 size/inline variants x 2 markup shapes x 6 contexts (bare, `.app`, `.rh-series`, `.rh-native .rh-series`, `.rh-native`,
   `.rh-stats-page`), every element and every computed property, measured with the real stylesheets and again with the layer wrapper removed in place (the
   same cascade as before the pilot). Zero diffs required;
3. the harness's own proof: an unlayered same-specificity rule is planted at the head; the layered cascade lets it win and the flat one does not, and the
   spec requires that diff to be reported. This is the permanent deliberate-mismatch check.

Not covered: the "before" state is reconstructed by flattening in the browser, not by a second build of the old code; the real `SeriesStrip` in a live
multiplayer match is not driven (its markup is reproduced); WebKit is not run (see support below).

## Browser support

`@layer` needs Safari 15.4, Chrome 99, Firefox 97. **The web floor is Safari 15.4+ / Chrome 99+ (Firefox 97+).** The app already needs newer engines for
`:has()`, `color-mix()` and `dvh` (for example `toast.css` uses `:has()`), so `@layer` raises no floor. The iOS app's `IPHONEOS_DEPLOYMENT_TARGET` is 16.4
(`client/ios/App/App.xcodeproj/project.pbxproj`, all four configurations), so every supported WKWebView has it. A browser below the floor would drop the
`@layer` block (and with it the `StatValue` rules), but it is already below what the rest of the app needs.

## Measured effect

CI-equivalent build, `checkBundleRatchet.mjs`: OK, no BASELINE commit needed. In the built `app-core` stylesheet (410,804 bytes) the order statement is the very first
rule (73 bytes of source) and the StatValue rules sit in one `@layer rh-components{...}` block in the position the file had before, so the CSS order check passes
(`layers.css` and `StatValue.css` are reported as not anchored: their first rule is an `@layer` statement or block, which the anchor matcher cannot read; 40 of 48
sheets are anchored, above the 80 percent floor). Added bytes are the statement plus the block wrapper, about 100 bytes minified, inside the 1,000 byte tolerance.
Computed styles: zero diffs across 138+ measured elements (see spec). The spec passed 10 times in a row with `--retries=0 --workers=1` (30 of 30), and on the old
code the first test fails (no layer, no order statement) and the planted-rule self-test fails (no layer to lose).

## Recommendation

**Go for this pilot, and go for a measured wider rollout after the freeze, on the conditions below.**

Why this pilot is safe: a layer is only free where no lower-specificity unlayered rule sets the same properties on the same elements. `StatValue` never won
an overlapping property against an unlayered rule: the only unlayered rules that touch its classes (`SeriesStrip.css`, `dossierRecord.css`) already out-rank
it by specificity, so the layer cannot change who wins. The equivalence test therefore proves "no change" for the real stylesheets, and only the planted rule
in the self-test exercises a genuine conflict (it shows the harness would report one).

- The mechanism works under this project's toolchain (Vite dev and build, PostCSS with Tailwind v3, esbuild minify, CSS order check) with the `rh-` names.
- The big value is later: moving screens into `rh-screens` and legacy globals into `rh-base` so that new code stops depending on specificity and
  `!important`. That inverts priorities for any file moved down, so move a base/legacy file into a layer only together with everything that currently
  out-ranks it, or leave it unlayered (unlayered always wins, which is the safe default for legacy).
- Do not touch `walnut-live.css` or the `native-landscape.css` font rules as part of a rollout without owner sign-off.

### Rollout conditions (not part of this PR)

1. `scripts/cssOrderCheck.mjs`: make `topLevelRules` descend into `@layer` blocks. Today a layered file's first top-level rule is the layer block, which the
   anchor matcher cannot read, so each layered file becomes "unanchored"; with more files layered, 40 of 48 anchored would fall below the 80 percent floor.
2. Assert that the built eager CSS starts with the layer-order statement (the pilot only observed it once in `app-core`).
3. Add WebKit to the equivalence spec (it runs in Chromium only).
4. The spec's first test requires every layered selector to start with `.rh-stat`; it must be changed when a second surface is layered.
5. The spec runs against the dev server, not the minified production build. Run it (or an equivalent check) against the built CSS before widening.
6. Parameterise the spec's fixtures per surface and repeat the equivalence run for every surface moved.
