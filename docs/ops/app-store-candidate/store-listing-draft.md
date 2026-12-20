# App Store listing draft (iOS 1.0)

> **Superseded 2026-12-20 by [`store-listing-final.md`](store-listing-final.md)** (checked field lengths, claim-by-claim evidence, age-rating
> answers) and [`app-review-notes.md`](app-review-notes.md). Kept as history.

Draft for the owner to edit and paste into App Store Connect. Written 2026-12-17 against the surface in
[native-surface-audit.md](native-surface-audit.md). Guideline 2.3: the text may describe only what a reviewer can
find in the build. Check every line against the audit before pasting. Nothing here is submitted.

## Rules used to write it

- Only features that are live in the iOS build: Play vs Fritz, Daily Fritz, Daily Puzzles, online Quick Match (ranked),
  private rooms by code, Learn, Social (friends, leaderboards, profiles), Settings.
- **Not mentioned, on purpose:** tournaments (off), guest play (off), chat (preset emotes only), Journey (hidden),
  spectating (off), invite links opening the app (no deep-link handler), and **game review** (see the review note).
- No claims about ratings, prizes, rankings of the app, "number one", or anything that cannot be shown on screen.
- Do not name another game or brand.

## Fields

| Field | Limit | Draft | Length |
|---|---|---|---|
| Name | 30 | Racehorse Dominoes | 18 |
| Subtitle | 30 | Daily dominoes strategy | 23 |
| Promotional text | 170 | A daily race against Fritz, a daily puzzle, and ranked online matches. Learn the game in one coached match, then play for a rating. | 138 |
| Keywords | 100 | dominoes,strategy,puzzle,daily,multiplayer,board game,fritz,ranked,brain,tiles | 79 |
| Category | | Primary Games > Board; secondary Games > Strategy | |
| Support URL | | https://playracehorse.com/support | |
| Privacy Policy URL | | https://playracehorse.com/privacy | |

Counts are as written here and should be re-checked in App Store Connect, which counts characters itself (Unverified).

## Description (draft)

Racehorse Dominoes is a strategy dominoes game built around a race to the target score. Every move is a decision: what to
play, what to hold, and when to draw.

PLAY EVERY DAY
Daily Fritz is a best-of-three set against our dominoes engine, Fritz. Everyone gets the same set each day, and the day's
results appear on the leaderboard. Daily Puzzles gives you a fresh dominoes position to solve.

PLAY FRITZ ANYTIME
Choose a difficulty from Rookie to Master and play a full game against Fritz at your own pace, with a 7 or 14 tile hand.

PLAY PEOPLE
Quick Match pairs you with another player online for a ranked game. Start a private room and share the room code to play a
friend, then play the rematch.

NEW TO THE GAME?
Learn starts with a coached game where every move is explained, plus How to Play and practice drills.

SOCIAL
Add friends, follow the leaderboards and view player profiles, rating history and stats. You can block and report players
from their profile or during a match.

YOUR DATA
You can create an account with an email address and password, and you can delete your account and its data from Settings.
Racehorse Dominoes has no ads and no purchases.

An internet connection is required.

## Review notes for App Review (draft; goes in the App Review Information field, not the public listing)

- The app is a native game shell around our own game; it needs an internet connection and signs in with email and password
  only (no third-party sign-in).
- Demo account: see [production-test-accounts.md](production-test-accounts.md). Provide **two** accounts, because Quick Match
  needs a second player; the quickest way to test multiplayer with two devices is **Multiplayer > Private**, share the code.
- Account deletion: Settings > Delete account. Report and block: a player's profile, and during a match.
- Tournaments and guest play are not enabled in this version.

## Review note: game review

The 2026-12-17 audit found post-game review is open to every signed-in account in code, while whether it works depends on
server flags (launch decision D3). Until D3 is decided and a build flag exists, **leave review out of the description and the
screenshots**. If review ships on, add a "REVIEW YOUR GAMES" paragraph and a screenshot of a real review taken from a build
where it works.

## Screenshots (6.9" landscape, 2868 x 1320)

Suggested order, each from a real build with a demo account: Home, Quick Match found, a match in play, Daily Fritz set,
Daily Puzzles, Learn (guided game). No tournament, Journey or review screen unless the audit changes.

## Unverified

Character counts; whether the name "Racehorse Dominoes" is available in App Store Connect; the exact wording Apple expects
for UGC and age answers; whether "ranked" will need a definition in the review notes.
