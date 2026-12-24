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

`@layer` needs Safari 15.4, Chrome 99, Firefox 97. The iOS app's `IPHONEOS_DEPLOYMENT_TARGET` is 16.4
(`client/ios/App/App.xcodeproj/project.pbxproj`, all four configurations), so every supported WKWebView has it. Web visitors on older browsers would not
get the `StatValue` rules at all (an unknown `@layer` block is dropped), so before any wider rollout the web support floor must be stated; the pilot
surface is the series score strip only.

## Measured effect

MEASURED_PLACEHOLDER

## Recommendation

RECOMMENDATION_PLACEHOLDER
