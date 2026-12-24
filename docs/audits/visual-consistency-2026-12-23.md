# Visual consistency audit, shipped surfaces (2026-12-23/24, polish lane C part 1)

Method: the production web build and the iOS-mode build (`vite build`, `--mode ios`) were served statically with `/api` answering 503 (so everything is
the signed-out, no-data state), driven in headless Chromium at web phone portrait 390x844, web landscape 844x390, `.rh-native` landscape 844x390,
667x375 and 932x430 (class set after `goto`) and desktop 1280x800, on 13 routes: Home, Single Player, Play vs Fritz setup, Learn, How to Play,
Daily Fritz, Puzzle Rush, Social, Stats, Settings, Terms, Privacy, Support (78 captures). For each page the script collected the computed font
family of every visible text node, border radius, font and height of every button, and text clipped by `overflow:hidden` or ellipsis. I viewed 6 of
the 78 images (Home and Solo native, Social phone, How to Play phone, Settings native, Home after the fix); the rest were judged from the numbers only.
Screenshots are not committed except the 4 small before/after files below.

**Not covered:** signed-in screens, a Play vs Fritz match and its result, Daily Fritz play and result, the sign-in dialog, loading and error states with real
data (the 503 backend makes feed screens show "unavailable", which is an artefact, not a finding), and any real iPhone. A token and radius sweep of all CSS
was not done (no mass refactor was asked for; the CSS ratchet only counts increases).

| Id | Surface | Viewport | Evidence | Severity | Fix or deferral |
|---|---|---|---|---|---|
| V1 | Home (title, subtitle, card titles and descriptions, streak strip) and Single Player (subtitle, card titles, descriptions), Learn on native | all six | the root `.app` rule in `App.css` started its stack at `system-ui`, so text that sets no family rendered in San Francisco or Segoe UI; 12 elements on Home and 7 on Solo in the survey; `docs/polish-audit/fixes/visual-consistency/before-*.jpg` and `after-*.jpg` | P1 (first screen, breaks the two-font rule) | **Fixed in this PR**: `.app` now starts at `var(--font-body)`, and the native-landscape override of the Solo and Learn subtitles (`native-landscape.css`, which forced `system-ui` under `.rh-native` and outranked the `.app` fix) uses `var(--font-body)` too; failing-first Playwright spec `e2e/font-tokens.spec.ts` (4 sizes including `.rh-native` set after goto, x 6 routes), failed on the old code, 40 of 40 pass with `--repeat-each=10 --retries=0` |
| V2 | How to Play step rail | phone portrait, web landscape | step labels cut to "RAC...", "TUR...", "SCO..." (`learn-academy__path-name`, ellipsis); the numbers still identify the steps | P2 | deferred, about 0.5 day (shorter labels or a two-line rail) |
| V3 | Settings (signed out) | native 844 | the Sign in button is a blue filled pill with a glow while the primary action on Social is a gold rectangle and on How to Play a green rounded button: three primary-button variants on three screens of the same type | P2 | deferred, about 1 day (one primary-button variant; needs an owner call on which accent) |
| V4 | Social | phone | filter chips and buttons use 4px radius, other hubs 10 to 12px on their buttons (Home, Solo 10px, Fritz setup, Learn, Daily Fritz, Puzzle Rush 12px, Settings 8px and 10px): five radii on hub buttons. The rule allows rounded hubs and 4px controls, so it is a policy question, not a defect | P2 | deferred, about 1 to 2 days to unify; owner decision |
| V5 | Solo, Learn | native 844, 667, 932 | card description text (`sp-solo-mode-card__desc-full`) reports clipped overflow in 2 to 3 cards at native sizes; the 844 capture showed no visible cut-off on Solo, so it may be hidden by design | P2, unconfirmed | deferred; the earlier polish audit (`docs/POLISH_AUDIT_2026-12.md`) tracks the same area |
| V6 | Daily Fritz | native | date and "Same for all" (`rh-web-only`) report clipped overflow but are web-only text hidden on native | none | no action |
| V7 | Home | native | the Home title element is hidden by design (`native-landscape.css` draws "Today's Race" in the top bar) | none | no action |
| V9 | Tournament screen (`client/src/styles/home-hub.css` about line 1400) | not reachable in v1 | the `.tournament-screen` rule starts its font stack at `'SF Pro Display', system-ui, -apple-system`, outside the two-font rule | P2, not in v1 scope (tournaments are OUT, `VITE_ENABLE_TOURNAMENTS=false`) | deferred, about 0.25 day when tournaments are revisited |
| V8 | The 6 routes the spec covers (of the 13 surveyed) | all six | no horizontal page scroll anywhere; no visible text outside Outfit and Barlow Condensed after V1 on the 6 routes the spec covers (the first version of the fix missed the native subtitles; the spec now covers them) | pass | |

Counts by launch triage: P0 0, P1 1 (fixed), P2 5 (listed with sizes above), no action 2.
