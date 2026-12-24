# Home visual redesign audit (2026-12-24)

Status: SKELETON, screenshots and variants pending (capture queued behind the shared heavy lock). Tier A, docs only. No app code changes.

Hierarchy to keep: Daily Fritz first, Puzzle Rush second, guided first game third.

## 1. Findings from the code read (screenshots pending)

| # | Issue | Where | Notes |
|---|-------|-------|-------|
| a | Guided line and How to Play link sit unevenly | `client/src/home/components/HomeFirstGameCard.css:3-27`, `:69-79`, `:126-129`; `HomeScreen.tsx:346-353` | Signed-out wrapper is borderless with a flex-grown neon button; the first-game card has border, glow and text. The link is `display: none` in `--short-landscape`; owner ruled an inline landscape follow-up. |
| b | Daily Fritz text collides with robot art | `client/src/screens/RacehorseHomeArt.css:176-252`, `:761-783`, `:857-1060`; `HomeScreen.tsx:385-424` | Text column is 56% on phone and unbounded on desktop while art is `cover` with a mask fade. Puzzle Rush h2 is a fixed 44px with no phone size (`HomeScreen.tsx:431`). To confirm by screenshot. |
| c | Sign-in asked several times signed-out | see section 2 | |
| d | Rainbow nav | see section 3 | |
| e | Gradients on Home chrome, against the no-gradient rule | `HomeScreen.tsx:340`, `:471`, `:482`; `GlobalNav.tsx:272-273`, `:286`; `RacehorseHomeArt.css:176-295` | |

## 2. Sign-in asks (signed-out Home)

1. Puzzle Rush button "Sign in to play": `HomeScreen.tsx:457`.
2. Daily Fritz button "Sign in to play" (guest play off) or "Play as guest" (on): `client/src/home/homeDailyCardPresentation.ts:76`.
3. Header account button "Sign In": `client/src/components/GlobalNav.tsx:255`, `:454`.
4. Streak strip "Sign in to track your streak": `client/src/home/components/HomeStreakStrip.tsx:59`.

## 3. Nav colour inventory

- `client/src/components/nav/appPrimaryTabs.ts` `APP_PRIMARY_TAB_COLORS`: Single Player `#9B6CFF`, Multiplayer `#3FA7FF`, Learn `#19D8A2`, Tournament `#F5A524`, Social `#0ea5e9`. These are hardcoded hex values: a token violation (client/CLAUDE.md rule 1).
- `MODE_NAV_ACCENT` (same file): `#9B6CFF`, `var(--tier-elite)`, `var(--tier-standard)`.
- Home mode row, `HomeScreen.tsx:34-48`: five different tokens, icon and label both coloured.
- Consumers: `AppBottomTabBar.tsx:69-71`, `GlobalNav.tsx:350`.

## 4. To come

Design principles, per-variant rationale (A quiet hierarchy, B editorial), risks (home-fit, home-native-first-game-layout, tight-screens), effort, recommendation, what would be Tier B, screenshots.
