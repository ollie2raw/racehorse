# App Store listing, final text (iOS 1.0)

Paste-ready. Supersedes [`store-listing-draft.md`](store-listing-draft.md). Written 2026-12-20 against `origin/main` (iOS
`MARKETING_VERSION 1.0`, `IPHONEOS_DEPLOYMENT_TARGET 16.4`). Nothing here has been entered in App Store Connect. Every field
has a length checked by script (the command is at the bottom) and every sentence of the description is mapped to the code that
makes it true in section 3. Guideline 2.3: the listing may describe only what a reviewer can find in the build.

## 1. Fields

| Field | Limit | Text | Chars |
|---|---|---|---|
| Name | 30 | `Racehorse Dominoes` | 18 |
| Subtitle | 30 | `Daily dominoes strategy` | 23 |
| Promotional text | 170 | `A new Daily Fritz set and a new puzzle every day, ranked online matches, and a coached first game. Race to the target score.` | 124 |
| Keywords | 100 | `puzzle,daily,multiplayer,board game,fritz,ranked,brain,tiles,online,friends,dominos,rush,ghost,learn` | 100 |
| What's New (1.0) | 4000 | `First release of Racehorse Dominoes.` | 36 |
| Support URL | | `https://playracehorse.com/support` | |
| Marketing URL | | `https://playracehorse.com` | |
| Privacy Policy URL | | `https://playracehorse.com/privacy` | |
| Terms of Use (optional EULA link, in the description footer) | | `https://playracehorse.com/terms` | |
| Primary category | | Games, sub-category **Board** | |
| Secondary category | | Games, sub-category **Strategy** | |
| Copyright | | `2026 Oliver Javad Morid` (App Store Connect adds the symbol itself; matches the seller name on the account: CONFIRMED by the owner 2026-12-24, see §5) | |
| Price / availability | | Free, no in-app purchases, countries per owner | |
| Version | | 1.0, build per upload (raise for every upload) | |

Keyword notes: App Store search already indexes the name, subtitle and category, so `dominoes` and `strategy` are not repeated.
`dominos` is the common misspelling players type. Do not add competitor game names or brands (Guideline 2.3.7).

## 2. Description (paste as one block)

```
Racehorse Dominoes is a strategy dominoes game built around a race to the target score. Every move is a decision: what to play, what to hold, and when to draw.

PLAY EVERY DAY
Daily Fritz is a best-of-three set against our dominoes engine, Fritz. Everyone gets the same set each day, and the day's results appear on the leaderboard. Puzzle Rush gives you a fresh set of dominoes puzzles to solve against the clock, in three stages.

PLAY FRITZ ANYTIME
Choose a difficulty from Rookie to Master and play a full game against Fritz at your own pace, with a 7 or 14 tile hand. Ghost Mode lets you race a ghost built from how you play.

PLAY PEOPLE
Quick Match pairs you with another player online for a ranked game. Start a private room and share the room code to play a friend, then play the rematch.

NEW TO THE GAME?
Learn starts with a coached game where every move is explained, plus How to Play and practice drills.

SOCIAL
Add friends, follow the leaderboards and view player profiles, rating history and stats. You can block and report players from their profile, and report a player during a match.

YOUR DATA
Create an account with an email address and password, and delete your account and its data from Settings. Racehorse Dominoes has no ads and no purchases.

An internet connection is required. Landscape only.

Terms of Use: https://playracehorse.com/terms
Privacy Policy: https://playracehorse.com/privacy
```

Differences from the draft (each was a claim that was imprecise): "Daily Puzzles gives you a fresh dominoes position to solve"
became **Puzzle Rush ... against the clock, in three stages** (the screen is titled Puzzle Rush with Warm-Up, Building and Master
stages; the Home card is "Daily Puzzles"); **Ghost Mode** added with the wording the privacy policy already uses ("ghost profiles
built from how you play"); **Landscape only** added (it is a hard constraint a reviewer will notice).

Deliberately absent: tournaments (off: `VITE_ENABLE_TOURNAMENTS=false`), guest play for ranked and Daily Fritz (off), chat (preset
emotes only), Journey (hidden for non-admins), spectating (off), invite links opening the app (no deep-link handler), game review
(hidden unless `VITE_ENABLE_REVIEW=true`, off in `.env.ios.example`; add a "REVIEW YOUR GAMES" paragraph only if a build with it
on is submitted).

## 3. Every claim checked against the build

| Claim | Evidence (read 2026-12-20) | Status |
|---|---|---|
| Race to the target score | scoring/race track is the product's core; see `docs/ops/app-store-candidate/native-surface-audit.md` Home/Multiplayer rows | Verified in code, not on a device |
| Daily Fritz, best of three | Daily Fritz hub screen reads "Best of 3"; `getDailyFritzGameSeed(runDate, gameNumber)` in `server/src/dailyFritz.ts` | Verified |
| Same set for everyone each day | seed derives from `runDate` and game number only (`getDailyFritzGameSeed`, `server/src/dailyFritz.ts:79`) | Verified |
| Results on a leaderboard | `dailyFritzLeaderboard` mode, audit §1 | Verified in code |
| A new puzzle every day (promo); Puzzle Rush, three stages, against the clock | Server route `/api/puzzle-rush/today` (listed live in `docs/LAUNCH_V1.md` §0); hub shows a DATE card and "TODAY'S DAILY"; hub shows "Beat the clock. Bank points." and stages Warm-Up / Building / Master (`docs/polish-audit/after/b2-puzzle-rush-667x375.jpg`) | Verified in a browser build |
| Rookie to Master, 7 or 14 tiles | tier labels Rookie, Standard, Elite, Master in `client/src/bot/PlayVsFritz.tsx:121-145`; audit row `botSetup` | Verified |
| Ghost Mode, ghost built from how you play | audit row `ghostSetup`; privacy policy "ghost profiles built from how you play" | Verified in code |
| Quick Match ranked, online | audit row `multiplayer`; launch doc "Quick Match (ranked, rating window)" | Verified in code; **no two-player run seen in the iOS build** |
| Private room by code, rematch | audit row `multiplayer`, section 0 "Rematch / series, private rooms" | Verified in code |
| Learn: coached game, How to Play, drills | audit rows `learn`, `noBrainer` (The Lab = practice drills) | Verified |
| Friends, leaderboards, profiles, rating history, stats | audit row `friends/leaderboard/profile/stats/ratingHistory` | Verified in code |
| Block and report from a profile; report during a match | Block and Report: `moderation/PlayerSafetyActions.tsx`, rendered only in `social/PublicProfileScreen.tsx:97`. In match: `RoomReactions` `onReport` (`match/LiveMatchScreen.tsx:844`), **report only, no block**. [production-test-accounts.md](production-test-accounts.md) checks 1, 13, 14 | Verified in code; **live production check (14 items) not recorded as run** |
| Email and password account, delete from Settings | Settings > Delete account (`SettingsScreen.tsx:307`); no third-party sign-in | Verified |
| No ads, no purchases | no StoreKit, ads or purchase library in `client/package.json` or the SPM `Package.swift` (grep, 2026-12-20) | Verified |
| Internet required | server-authoritative game; no offline mode | Verified |
| Landscape only | `Info.plist` `UISupportedInterfaceOrientations` = LandscapeLeft, LandscapeRight | Verified |
| iPhone only | `TARGETED_DEVICE_FAMILY = 1` | Verified |

Still unverified (needs a person or a device): that the name "Racehorse Dominoes" is free in App Store Connect; that App Store
Connect's own counter agrees with the counts above; that a signed-in screen looks as described on a physical iPhone (no signed-in
iOS screen has been seen, per `docs/LAUNCH_STATUS.md`).

## 4. Age rating questionnaire (owner submits; recommended answers)

Apple's current questionnaire asks the questions below. Answers follow the build; where Apple's wording leaves room, the
conservative answer is given and flagged.

| Question | Answer | Why |
|---|---|---|
| Cartoon or fantasy violence, realistic violence, graphic violence | None | A dominoes game; no violence anywhere |
| Sexual content, nudity, profanity or crude humour | None | No such content; no free text between players |
| Horror / fear themes | None | |
| Alcohol, tobacco or drug references | None | |
| Medical or treatment information | None | |
| Simulated gambling | **None** | No wagering, stakes, currency, loot boxes or prizes. Ratings and streaks are points only |
| Real-money gambling, contests | None | Tournaments are off and carry no prizes in any case |
| Unrestricted web access | **No** | No in-app browser; Privacy, Terms and Support are in-app reading pages |
| Messaging / chat between users | **No** | Preset emotes only; no free text anywhere |
| User-generated content | **Owner ruling 2026-12-26:** usernames only, with report, block and filter (not a flat No) | The only user-authored text players see is another player's username; the filter, report and block are all present. Confirm Apple's wording at submission |
| Parental controls, age assurance | None | |

Expected result: **4+** with the answers above. The live Terms page (checked 2026-12-20) says "You must be 13 or older to create an
account"; that number is built from the owner's `VITE_LEGAL_MINIMUM_AGE` (`client/src/legal/legalConfig.mjs`), so confirm the value
in the `.env.ios` you archive is `13` and matches the website. A 4+ rating with a 13+ account policy is allowed; it is not a "Made
for Kids" app, so do not tick that. Confirm the final rating screen in App Store Connect before saving.

## 5. Owner facts this file cannot know

| Item | Note |
|---|---|
| Seller / copyright name | Seller name CONFIRMED 2026-12-24: **Oliver Javad Morid** (Apple legal name, individual). The live privacy and terms pages still name the operator as Oliver Morid until the Vercel value is updated (OWNER_ACTIONS row 19). The copyright line must match the seller name on the Apple account: an individual enrolment shows the personal name, an organisation shows the entity |
| Support address | `support@playracehorse.com` must receive mail before submission: [zoho-mailbox-guide.md](zoho-mailbox-guide.md) |
| Name availability | Check at App Store Connect "New App"; fallback names within 30 characters are the owner's call |
| Countries, release mode | Recommend manual release |

## 6. Re-check the lengths

```sh
node -e '
const f={Name:"Racehorse Dominoes",Subtitle:"Daily dominoes strategy",Promo:"A new Daily Fritz set and a new puzzle every day, ranked online matches, and a coached first game. Race to the target score.",Keywords:"puzzle,daily,multiplayer,board game,fritz,ranked,brain,tiles,online,friends,dominos,rush,ghost,learn"};
const max={Name:30,Subtitle:30,Promo:170,Keywords:100};
for (const k in f) console.log(k.padEnd(9), String(f[k].length).padStart(3), "/", max[k], f[k].length<=max[k]?"ok":"TOO LONG");'
```
