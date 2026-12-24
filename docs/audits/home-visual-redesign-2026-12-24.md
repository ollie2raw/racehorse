# Home visual redesign audit (2026-12-24)

Tier A, docs and screenshots only. No app code is changed by this PR. Owner chooses a variant; implementation would be a separate Tier B PR.
Hierarchy kept in every proposal: Daily Fritz first, Puzzle Rush second, guided first game third.

Method: the real app on a throwaway Vite server (HEAD `5c75dffc`), shipped config (guest play OFF, tournaments OFF) unless stated, driven by a throwaway Playwright script using the existing mobile fixtures and dev e2e auth (no real credentials). Signed-out = no session; signed-in = `home/not-played` fixture. Viewports 1280x800, 390x844, 844x390, 667x375. These are plain browser viewports: the `.rh-native` class is not set, so the native shell can differ slightly. Variants were applied as throwaway edits in the scratch worktree and reverted; no mock code is committed (described below). Images are in `home-visual-redesign-assets/` (`current-*`, `A-*`, `B-*`).

## 1. Findings

| # | Finding | Evidence (file:line) | Screenshot |
|---|---------|----------------------|------------|
| a | Guided line and the "or read How to Play first" link sit unevenly. The signed-out card is a bordered box with a primary button, a dim "Not now" and an underlined link of three different heights/weights; on phone the link wraps to its own row, left-aligned under the buttons. In short landscape the link is removed entirely (`display: none`). The neon-bordered box is a heavy glow competing with the Fritz CTA. | `client/src/home/components/HomeFirstGameCard.css:3-27`, `:69-79`, `:126-129`; `client/src/home/components/HomeFirstGameCard.tsx:36-50`; `client/src/screens/HomeScreen.tsx:346-372` | current-signedout-phone, current-signedout-land667 |
| b | Daily Fritz and Puzzle Rush text runs across the art on desktop: "for everyone" sits over the robot's eyes, "you can." over the domino tile. `.home-card-text` is `max-width: none` on desktop while the art is `cover` and only mask-faded; the scrim does not reach the text. Puzzle Rush h2 is a fixed 44px with no phone size, unlike Fritz (27px). Phone is clean (56% text column). | `client/src/screens/RacehorseHomeArt.css:176-252`, `:255-295`, `:761-783`; `HomeScreen.tsx:390-391`, `:431-432` | current-signedout-desktop |
| c | Signed-out Home asks the player to sign in 4 times in one view (3 with guest play ON for Fritz). See section 2. | see section 2 | current-signedout-desktop, current-guestplay-signedout-phone |
| d | Rainbow nav: five accents across five destinations. See section 3. | see section 3 | current-signedout-desktop |
| e | Gradients on Home chrome, against the "matte, no gradients" rule: hero wash, mode row background and per-cell sheen, nav bar background and fade, art veils and scrims. | `HomeScreen.tsx:340`, `:471`, `:482`; `client/src/components/GlobalNav.tsx:272-273`, `:286`; `RacehorseHomeArt.css:176-252` (art masks/veils) | n/a |
| f | Phone, signed out: the page scrolls (`.home-main` content 865px in 727px) and the streak strip is half under the bottom tab bar; signed in it fits (727/727). Landscape fits at both sizes. | measured via `scrollHeight` in the capture script | current-signedout-phone |
| g | Hard-coded hex nav colours (`#9B6CFF`, `#3FA7FF`, `#19D8A2`, `#F5A524`, `#0ea5e9`) in `appPrimaryTabs.ts`, a token violation (client/CLAUDE.md rule 1: never hardcode hex values). Also `themeVars` hex block in `HomeScreen.tsx:303-315` and inline hex in card headings (`#F3C464`, `#C4C1CC`). | `client/src/components/nav/appPrimaryTabs.ts` (`APP_PRIMARY_TAB_COLORS`, `MODE_NAV_ACCENT`) | n/a |

## 2. The sign-in asks (signed-out Home)

| # | Ask | Where | Visible when |
|---|-----|-------|--------------|
| 1 | Daily Fritz button "Sign in to play" (becomes "Play as guest" when guest play is ON) | `client/src/home/homeDailyCardPresentation.ts:41`, `:76` | always |
| 2 | Puzzle Rush button "Sign in to play" | `client/src/screens/HomeScreen.tsx:457` | always |
| 3 | Header account button (arrow icon on phone, "Sign In" on desktop) | `client/src/components/GlobalNav.tsx:255`, `:447-454` | always |
| 4 | Streak strip title "Sign in to track your streak" (strip is hidden in short landscape) | `client/src/home/components/HomeStreakStrip.tsx:56-60` | portrait and desktop |

The guided card and the welcome card do not ask for sign-in (they are the no-account path), but they sit between the two sign-in asks and the hero, so the eye reads: subtitle says "no account needed", then three buttons say "Sign in".

## 3. Nav colour inventory

| Surface | Colours | File |
|---------|---------|------|
| Desktop top nav tabs (non-Home screens) | per tab: purple, blue, teal, amber, sky (hex) | `components/nav/appPrimaryTabs.ts` `APP_PRIMARY_TAB_COLORS`, used at `GlobalNav.tsx:350` |
| Mobile bottom tab bar | active icon/label uses the same per-tab hex | `components/nav/AppBottomTabBar.tsx:69-71` |
| Home mode row (desktop, all five tabs lit at once) | `--accent-blue`, `--tier-master`, `--accent-amber`, `--accent-steel`, `--accent-teal`: icon, label and glow underline per cell | `HomeScreen.tsx:34-48`, `:483-495` |
| Per-screen override | gold, blue, purple | `appPrimaryTabs.ts` `MODE_NAV_ACCENT`, `activeColor` props |

Observed: on Home the five colours are all visible at once (the strongest rainbow); on phone the bottom bar is neutral on Home and only colours once a destination is active.

## 4. Design principles for the fix

1. One accent per surface. Destinations are neutral until active; the single active destination takes one accent. Gold stays Daily Fritz, blue stays Puzzle Rush, only on those cards.
2. One sign-in ask. The header owns "Sign in"; cards say what they do ("Play"); a tap that needs an account opens the gate then. Streak copy states what appears, not a request.
3. One shape for the guided entry, signed out or in, with the rules link always reachable (landscape included).
4. Text never shares pixels with art: cap the text column on every width.
5. Tokens only; no new fonts, no new gradients (and remove the existing Home ones as touched).
6. 44px targets and the viewport-locked shell stay (AGENTS.md section 6).

## 5. Variant A: quiet hierarchy (minimal change inside the current layout)

Mock edits (throwaway, not committed): neutral tab colours (all five tabs map to `--text-secondary` on Home and `--tier-standard` when active elsewhere); "Sign in to play" becomes "Play" on both cards (header remains the one ask); streak strip signed-out copy becomes "Daily streak: Streak and weekly goal appear here once you have an account"; guided entry gets the same border/padding as the first-game card and the How to Play link is shown inline in short landscape (copy shortened to 12px in landscape so it stays one row at 667); desktop text column capped at 36% (Fritz) and 50% (Puzzle).
Result: items a, b, c (one ask: header), d fixed on desktop/phone/landscape; 667x375 keeps one row for the guided line and fits (`.home-main` 258/258). Not addressed: gradients (e), phone signed-out scroll (f).
Images: A-signedout-desktop, A-signedout-phone, A-signedout-land667.

## 6. Variant B: editorial (bolder hero and cards, same hierarchy)

Mock edits (throwaway): left-aligned 52px hero on desktop; Daily Fritz as the featured card (1.6fr) with Puzzle Rush supporting (1fr, 34px heading, text column 46%); the guided/welcome/first-game line moves below the daily cards as a quiet hairline row with no neon box (keeps it third in the hierarchy, and removes the box-above-card clash); signed-out streak strip hidden (the header is the only ask); same neutral nav and "Play" copy as A; link inline in landscape.
Result: fixes a to d, and f (phone content 796 vs 865 signed out; signed-in unchanged at 727/727, no page scroll). Larger Fritz card gives the robot room. Risks: the Puzzle art is cropped at the right on desktop (tile arrow cut) and needs a crop pass; moving the guided line changes DOM order, which the geometry specs assert.
Images: B-signedout-desktop, B-signedout-phone, B-signedout-land667.

## 7. Risks (both variants)

- Geometry specs that pin this layout and run on main: `home-fit.spec.ts`, `home-native-first-game-layout.spec.ts`, `home-visual-conformance.spec.ts` (card widths within 3px, gap 9-16px, streak strip clearance, 44px buttons), `tight-screens` and `mobile-390*`. Pixel goldens for `home/not-played` and `home/completed` at 844x390 would be re-baselined in Variant B (guided line order) and possibly A.
- `home-funnel-signed-out.spec.ts` and `home-howto-link.spec.ts` assert the sign-in and How to Play copy/positions; "Sign in to play" strings would change.
- `check:css-ratchet` and the bundle ratchet: A is CSS-only and net-small; B adds one grid override and a DOM move, expected within 1,000 B.
- The streak strip hidden signed-out (B) removes the only place the streak is explained to a new visitor; marketing may want it kept as a quiet note.
- Colour change is cross-cutting: `APP_PRIMARY_TAB_COLORS` feeds the top nav, bottom bar and screen accents, so a restrained palette touches non-Home screens.
- Not verified: real iPhone native shell (`.rh-native`), WebKit rendering, Safari font fallback widths in CI, tournaments-on Home (5 tabs).

## 8. Effort

| | Scope | Estimate |
|-|-------|----------|
| A | 2 CSS files, 3 copy strings, one colour map; update 3-4 spec assertions; re-baseline goldens | about 1 day |
| B | A plus grid/hero restyle, DOM move, art crop, new goldens, spec reorder | 2 to 3 days |
| Nav palette only (either variant) | `appPrimaryTabs.ts` + Home mode row | half a day, can ship first |

## 9. Recommendation

Variant A first, with B's two best ideas taken as follow-ups: moving the guided line below the cards (it makes the hierarchy literal) and the wider Fritz card. A fixes all four owner issues with the smallest geometry risk and fits the post-freeze budget; B is the better design but a 2-3 day change to a layout under many geometry specs. The restrained nav palette is independent and should land first.

## 10. What would be Tier B

All of the above is client-only UI, CSS and copy, so each variant is Tier B (independent review, definition of done, owner audits afterwards). Anything touching the sign-in flow itself (auth gate on card tap, guest-play default) would be Tier C and is not proposed here.

## 11. Owner decisions

1. Variant A, B, or A now with B's moves later.
2. Nav palette: one accent (blue `--tier-standard`) for the active destination everywhere, or keep gold/blue on Fritz/Puzzle screens.
3. Signed-out streak strip: keep as a neutral note (A) or hide (B).
