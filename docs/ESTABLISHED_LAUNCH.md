# Established launch: the hard gate

Written 2027-01-02. Racehorse should feel like an established product on the day it is announced, not a first version.

**How this fits the other documents.** `LAUNCH_V1.md` decides whether we may **submit** to Apple (Friday 2027-01-22). This page decides
whether we may **press Release and announce**. Passing the first never implies the second: the approved build waits on "Manually release".
`LAUNCH_PLAN.md` says where players come from. If this page and the plan disagree on a date, a gate or the beta, this page wins.
One owner ruling here also changes `LAUNCH_V1.md`: guest daily play (below) is no longer simply out.

## The dates

Approved by the owner 2027-01-02.

| Date | What | If it slips |
|---|---|---|
| Fri 01-15 | Every new-look item in rows 1 to 3 merged, or cut | Cut it. It does not join the build |
| Mon 01-18 | Freeze for the submitted build: P0 fixes only | |
| Tue 01-19 | Featuring nomination sent | The launch date moves with it |
| Fri 01-22 | Submit, "Manually release" | |
| Mon 01-25 to Fri 02-05 | Beta: 50 to 100 dominoes players | |
| Mon 02-08 | **Go or no-go.** Read this table with the owner | Each missed row moves launch by a week, or is cut |
| Fri 02-12 | End of the six weeks. Last day for an updated build | |
| Tue 02-16 to Thu 02-18 | Announce, if every row below passes | |

The earlier ruling "no earlier than 02-09" still holds; six weeks from 01-02 ends on 02-12, so the first sensible launch days are 02-16 to 02-18.

## The gate

A row passes only on the evidence named. "It looks fine" and "tests pass" are not evidence. Nobody may mark a row passed for the owner.

| # | Row | Passes when | Evidence | Kill or cut | State 2027-01-02 |
|---|---|---|---|---|---|
| 1 | **Identity.** It looks like one product | The owner approves the eight main phone screens and eight desktop screens from photos, in one sitting, with no "fix this first" | The approved photo set, dated | After 01-15 no visual change goes in unless the owner calls it broken. Nitpicks are batched weekly | Home and loading screens live (#970, #971). Full set not yet approved |
| 2 | **Belonging.** You are someone here | A player can pick a character, it survives sign-out and a second device, and opponents see it on the match screens and leaderboards | Two real accounts on two devices, photos of each place | If it is not merged by 01-15, launch with initials. It must not hold the build | In progress. Art and database step not ready |
| 3 | **Feel.** Playing is a pleasure | At least ten beta answers to "how did placing tiles feel?", and no more than one in five says slow, fiddly or confusing | Beta answers | Any lost or misplaced tile on a phone is a P0 | Not measured |
| 4 | **Trust.** Results are never wrong | Zero lost results, wrong scores or wrong ratings during the whole beta; report and block proven on the live service | Beta log; the 14-item moderation check | One wrong rated result stops the beta until it is explained and fixed | Moderation live check not run. Report and block on a sideways phone is open in #969 |
| 5 | **No dead end without an account.** | A signed-out visitor can finish a game within three taps, and every locked feature says plainly why and what to do | A recorded walk-through on a phone and desktop | **Guest daily play is the main way in, so it is a priority.** It is cut only if the list below is not finished by 01-15. Then accounts stay the way in | Fritz, guided match and private rooms work signed out. Guest daily play is off |
| 6 | **Real phone.** | All 12 flows pass on two iPhones, on the exact build submitted | Recordings in the owner's private folder, result sheet filled in | Any P0 stops submission. A new build repeats the flows it touched | Build 1.0 (5) archived, not uploaded |
| 7 | **We can see what happens.** | The first-run funnel can be read from start to next-day return, for web and phone separately, and our own devices are excluded | A screenshot showing test visits by two or three people, on the website and an iPhone, from opening to a finished game to a second day. Then our own devices are filtered out | **Do not invite the beta before this passes.** Blind beta days cannot be got back | **Fails.** Games against Fritz and the guided match send nothing. See `BETA_AND_FUNNEL.md` |
| 8 | **Beta.** Dominoes players come back | See the numbers below | Dashboard plus written answers | See below | Not started. No testers recruited |
| 9 | **Steady service.** | Seven days in a row on the current setup with no outage, then any paid plans on for at least two days before launch with no outage, one backup restored, and account emails arriving from outside addresses | Dated log | Two outages in a week: no launch until the cause is fixed | Backup restore and outside email not proven |
| 10 | **Launch kit.** | Store page, six store pictures, a 20-second clip, the launch post and a press kit folder, every claim checked against the final build | Files in one folder, owner's OK | No clip or no approved store pictures: no launch. Press kit can be cut | Drafts only |
| 11 | **Name.** | A trademark check on "Racehorse Dominoes" has been read by the owner | The written result | A conflict stops all announcements | Not done |

## Guest daily play: what must be true by 01-15

Owner ruling 2027-01-02: hit this date. Cut guest daily play only if the safety work, the owner's SQL or the phone test is not done by then.

| By | What | Who | State 2027-01-02 |
|---|---|---|---|
| 01-05 | Run the count, then the SQL, step by step in `ops/guest-origin.md` | Owner | **Done 2027-01-01** (owner-run): 667 results counted, 0 affected; 0 marked after |
| 01-05 | Guest games never rated (#967): full run green, owner reads it, merged | Codex, owner | Draft, full run queued |
| 01-08 | Bot check on making a guest, in every sign-in path of the app, off until its key is set | Claude | Starting |
| 01-08 | A guest returning to a private room, also after making an account, and the two extra tests named in #967 | Codex or Claude, to agree | Not started |
| 01-08 | Result cards stop promising a streak; deleting a guest does not need a long machine-made name | Claude | Starting |
| 01-09 | Safety review of guest sign-in as a whole, findings fixed | Claude | Not started |
| 01-10 | Test build with guest play on, internal only | Claude prepares, owner uploads | Not started |
| 01-11 to 01-13 | Email sign-up from a guest against the real service, and all 15 lines of `ops/guest-device-pass.md` | Owner, with Claude watching | Not started |
| 01-14 | Privacy policy and App Store privacy answers match guest play being on | Claude drafts, owner reads | Not checked |
| 01-15 | **Yes or cut** | Owner | |

**The bot check has a trap.** Once it is on in Supabase, every sign-in must answer it, so any older app build loses sign-in. It may be switched on
only when the website and every app build still in use can answer it. Builds 1.0 (5) and earlier cannot.

A fail on lines 3, 6, 9 or 15 of the phone test cuts it, whatever the date.

**This replaces decision D4 and the guest-play line in `LAUNCH_V1.md`.** On a yes, the same day: update that page (the OUT list, D4, R6 and R9), the
store text and the review notes, and make a new build with guest play on. The test build itself is never submitted.

## The beta numbers

Fifty to 100 people is enough to find what is broken. It is **not** enough to trust small percentages, so the rules use counts and wide margins.
The targets are judgement, not benchmarks. All are per person with a `session_start`, our own devices removed.

| Measure | Go | Look harder before deciding | No-go |
|---|---|---|---|
| Finished a first game on day one | 60% or more | 40% to 59% | Under 40% |
| Finished a second game within 7 days | 40% or more | 25% to 39% | Under 25% |
| Played again the next day | 25% or more | 12% to 24% | Under 12% |
| Played on 3 or more days of the first 7 | 15% or more | 8% to 14% | Under 8% |
| Answered "very disappointed" to losing it (20+ answers; fewer means no verdict) | 40% or more | 25% to 39% | Under 25% |
| Crashes, or results lost | 0 open | | Any open |

**Who counts.** The two 7-day rows and the survey count only people who first opened the game by 01-31, and need at least 30 of them. The next-day
row counts people who first opened it by 02-06. Too few means no verdict on that row. If the beta is extended, these dates move a week too.

**Fewer than 50 people who opened it by 02-05 means no verdict**, not a pass. Extend by one week, once: that moves go or no-go to 02-15 and the
announcement to 02-23 at the earliest.

**No-go means fix and repeat, not announce anyway.** If two rounds are both no-go on next-day play, stop launch work and rethink the daily
reason to return. More traffic does not fix that.

## Cut from launch

Each is a real idea. None may hold the date. Reopening one needs the owner and something else removed.

- Tournaments, spectating, chat, clubs, seasons, badges, paid items, ads
- Journey beyond what ships today, and post-game review on the phone
- Push notifications and reminder emails. Next-day return is measured without them first
- Guest daily play, only if its list is not finished by 01-15
- Android and iPad
- Player photo uploads. Characters come from our set only, so there is nothing to moderate
- Any paid plan before the owner's spending gate
- Another palette, font or Home layout round

## Weekly rhythm

Monday: read this table, update the last column with dated evidence, name the one row most likely to miss. Friday: one batch of owner photo
approvals. No row is added after 01-15 unless a P0 proves it.

## Not verified

The state column comes from the repository and its documents, not from a live check. Store rules and review times are Apple's and can change.
