# Home polish (owner brief 2026-12-28)

All JPEGs are under 60 kB. `before-*` is origin/main at 83a63452, `after-*` is this branch. Captured with `evidence-capture.spec.ts.txt`
(copy to `client/e2e/` as a `.spec.ts`, set `EVID_OUT` and `EVID_TAG`, run under the heavy lock, delete the copy). Signed in = the repo's
mobile e2e fixture (`home/not-played`, no real credentials); signed out = no session. Native = `.rh-native` set after load.

## Contact sheets (start here)
- `contact-sheet-home-signedout.jpg`, `contact-sheet-home-signedin.jpg`: before (top row) and after (bottom row) at 1280x800, 1440x900, 390x844, 844x390, 667x375.
- `contact-sheet-guided-cta.jpg`: guided entry close-up, before (left) and after (right) at 1280x800, 390x844, 844x390, 667x375.
- `contact-sheet-guided-options.jpg`: Owner decision. A (implemented) solid green primary; B outlined green primary.
- `contact-sheet-hero-text.jpg`: hero heading and blurb at 2x, before and after (Fritz 1280, Rush 1280, Fritz 390, Rush 844).
- `contact-sheet-nav-phone-bar.jpg`: phone bar, default / hover / active / active+hover, after (top) and before (bottom).
- `contact-sheet-nav-home-row.jpg`: Home row at 1280x800 then 844x390, default / hover / focus-visible / pressed, after row then before row each.

## Individual images
- `{before,after}-home-{signedout,signedin}-{1280x800,1440x900,390x844,844x390,667x375}.jpg`
- `{before,after}-guided-{1280x800,390x844,844x390,667x375}.jpg`, `optionB-guided-{1280x800,390x844}.jpg`
- `{before,after}-hero-{fritz,puzzle}-{1280x800,390x844,844x390}.jpg`
- `{before,after}-nav-phone-{default,hover,active,active-hover,focus}.jpg`
- `{before,after}-nav-row-{1280x800,844x390}-{default,hover,focus,pressed}.jpg`

## Numbers
- `contrast.md`: worst-pixel contrast, hero cards, guided entry, and every bar state (all pass; lowest bar label 5.04:1).
- `computed-styles.md`: computed text-shadow/filter on hero text (before: heading and blurb carried a two-layer shadow; after: none everywhere) and the bar indicator geometry per state.

## Notes
- The Home row has no "current" tab (Home is not a mode), so its four states are default, hover, focus-visible and pressed (`:active`, which includes hover).
  The phone bar has a real current tab, so its four are default, hover, active, active+hover (plus focus in `*-nav-phone-focus.jpg`).
- The hero scrims and the dark band behind the blurb (PR #910) are unchanged; the contrast method hides text-shadow, so the removal changes no measured pixel.
- Signed-in Home with the new-account welcome or first-game card keeps its own quiet row (that card is a different component); only the signed-out guided entry changed.
