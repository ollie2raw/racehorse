# Social cold start audit, 2026-12-23

Scope: every social or competitive surface in the web and native-landscape client, read at 0 rows, 1 row and a few rows. The question for each is whether a near-empty product looks broken or invites play. Rules applied: no invented numbers, players or activity; nothing implies other people are online; no strength claims on Daily surfaces (`dailyFritzCopy.noStrengthClaims.test.tsx` stays green); one clear call to action.

Triage per `docs/LAUNCH_V1.md` section 6: P0 blocks v1, P1 is fixed now only if it takes under a day and is in scope, P2 is queued and not started. Social is IN scope (activity feed, friends, leaderboards, public profiles, stats, rating history).

Evidence is by code read plus component tests and the Playwright spec `client/e2e/social-cold-start.spec.ts` with a stubbed, empty social API. Nothing here was checked on a real device or against production data.

## Audit table

| # | Surface | 0 rows | 1 row | Few rows | Problem | Class | Action |
|---|---|---|---|---|---|---|---|
| 1 | Social, "Trending Players" rail | Blank card body (signed in) | Row shown with a rating change | Same | The rating change (`+22`, `+18`, `+12`) was a hard-coded string by position, not a measured value. Invented numbers on a public surface. The empty card had no text at all | P0 (fake number) | Fixed: removed the change, rating only; empty state reads "No ranked players yet." The card title is unchanged. Renaming it ("Top Players" or "Top Rated", since it lists the top 3 by rating, not movement) is a **P2 follow-up**: the heading is pinned by `e2e/routing.spec.ts:182`, the title of `e2e/social-rail-fits.spec.ts:80`, `socialBoard.css` and docs. The card now has distinct loading (blank), failed ("Couldn't load the leaderboard.") and empty states |
| 2 | Social, activity feed | "No activity yet" with an Add Friends button | Fine | Fine | The only button sent a new player to a friends list they do not have; nothing pointed at playing | P1 | Fixed: one button, Play vs Fritz (`botSetup`). Copy states only what is true |
| 3 | Leaderboard (Global, Weekly, By Mode) | One grey line, no action | Fine | Fine | Dead end on the board that most invites competition | P1 | Fixed: the line stays, plus one Play vs Fritz button. The Friends tab keeps its instruction with no button (Play there would compete with it) |
| 4 | Daily Fritz leaderboard | Text plus a hint, no action | Fine | Fine | The hint says to finish the set but there is no way to start it from here | P1 | Fixed: one Play Daily Fritz button (opens Daily Fritz). No strength words (pinned by test) |
| 5 | Puzzle Rush leaderboard | Text plus a hint, no action | Fine | Fine | Same dead end | P1 | Fixed: one Play Puzzle Rush button (returns to the Rush start screen) |
| 6 | Public profile, own, no rated games | Rating block plus a grid of "—" and zeros | n/a | Fine | Reads as a failed load | P1 | Fixed: the grid is replaced by "No rated games yet." and a Play vs Fritz button |
| 7 | Public profile, another player, no rated games | Same grid of dashes | n/a | Fine | Reads as a failed load | P1 | Fixed: "{name} has no rated games yet." No button (the header already has Challenge and Add Friend) |
| 8 | Social, "Recent Highlights" | Three tiles of "—" | Real values from the feed | Real values | Dashes are honest (no data) but look unfinished. The tiles are fit-pinned at three iPhone landscape sizes by `social-rail-fits.spec.ts` | P2 | Deferred: changing the tile structure would reopen a layout pin for a cosmetic gain |
| 9 | Social, "Online Now" | "No friends online right now." | n/a | Real presence only | Honest. Never claims other people are online | none | No change |
| 10 | Social, Suggested Rivals | "Add friends to get rival suggestions." | Friends only | Friends only | Honest | none | No change |
| 11 | Social, Recent Tournament Winners | Explanatory line | n/a | Real rows | Wording ("when your community posts results") is vague, behind the tournaments flag | P2 | Deferred |
| 12 | Friends list | "No friends yet. Add someone above." | Fine | Fine | Adequate: the add form is directly above | P2 | Deferred (a second action would compete with the add form) |
| 13 | Friends leaderboard tab | "Add friends to see..." | One row is you | Fine | Instruction is clear and the Friends page is one tap away in the nav | P2 | Deferred (a Find friends button was built, then dropped to stay inside the bundle budget) |
| 14 | Rival card (stats) | Renders nothing until a rival exists | n/a | Fine | Correct by design | none | No change |
| 15 | Rating history | "No rated games yet", copy only, inline styles | Chart with one point | Chart | No button, legacy inline styles in the empty block | P2 | Deferred: the empty block needs a rewrite to meet the style rules, not a one-line change |
| 16 | Tournament history | "No tournament results yet" with a hint | Fine | Fine | Adequate | P2 | Deferred |
| 17 | Tournaments hub | "No Live Event is scheduled right now." | Fine | Fine | Adequate and honest | none | No change |
| 18 | Leaderboard with one row (self only) | n/a | Row plus a pinned copy of the same row | Fine | Redundant, not broken | P2 | Deferred |
| 19 | Post-game review list, Games list | Not audited here | | | Owned by the review programme | P2 | Out of this lane |

## What changed

Small, in place edits to existing markup, using the `<Button>` primitive and existing tokens (no new component, no new font, no gradient, no `!important`). Rows 1 and 2 are in `ActivityFeedScreen.tsx`; row 3 in `LeaderboardScreen.tsx`; rows 4 and 5 in the Daily Fritz and Puzzle Rush leaderboard screens; rows 6 and 7 in `PublicProfileScreen.tsx`. `LeaderboardRoute` and `ProfileRoute` pass the new optional `onPlay` handler. The dead `.rh-sf-ranked-delta` CSS went with the invented number.

## Code-read confirmations

- Play vs Fritz setup (`botSetup`, `BotSetupRoute`) has no sign-in gate and calls `ensureGuestSession`, so the button works signed out (LAUNCH_V1 row for Single Player: a guest can play Play vs Fritz).
- Puzzle Rush leaderboard `onBack` is `setPhase('intro')` in `PuzzleRushScreen`: it lands on the Puzzle Rush start screen, which holds the Start button.
- The Daily Fritz empty-board button is hidden once today's set is finished; the Mentions feed filter shows no Play button.

## Server follow-ups (Tier C, not built)

- None found. Every fix reads data the client already receives.

## Not verified

- No real device, no production data, no signed-in walkthrough against the live API.
- The one-row leaderboard states (row 18) and the Highlights tiles (row 8) were read in code only.
- Before and after screenshots are from the dev server with a stubbed empty API, not from production.
