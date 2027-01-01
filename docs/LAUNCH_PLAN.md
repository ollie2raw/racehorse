# Launch plan: the first 1,000 players

Written 2027-01-01. How people find Racehorse, in what order things open, and what spending unlocks. The technical gate stays
`docs/LAUNCH_V1.md`; the submission day steps stay `docs/ops/submission-day-runbook.md`. Nothing here is posted, bought or switched on.

**Labels.** [Repo] is in this repository. [Source] was looked up 2027-01-01 and is listed at the end. [Guess] is a planning number with no
data behind it; replace it with real figures after stage 1.

## In one minute

1. **Who first:** people who already play dominoes for points (All Fives, Muggins). They need no lesson, and nobody else offers them a daily set everyone shares.
2. **What they get first:** a full game against Fritz, in the browser, with no account.
3. **Order:** small website test, App Store approval, then one public launch for both together.
4. **Money:** $0 until launch day, then about $70 a month.
5. **Main risk:** strangers opening Quick Match and finding nobody. Lead with Fritz and the daily games; do not promise live opponents.

## What counts as a player

**One person who finishes one game.** Visits and sign-ups are easier to get and prove less.

| Measure | Target by 1,000 players | How it is read |
|---|---|---|
| Finished a first game | 1,000 | PostHog `game_completed`, first time per person, split web and iOS [Repo] |
| Visitors who finish a game | 25% [Guess] | `session_start` to `game_completed` |
| Players who make an account | 20% [Guess] | Count of accounts, minus our own |
| Players back 7 days later | 15% [Guess] | PostHog retention on `game_completed` |

If the 7-day figure is under 5% after stage 1, stop and fix the game before sending more people. More traffic does not fix that.

Starting point: about 3 daily players and fewer than 10 real sign-ups (2026-10-04) [Repo]. PostHog counts browsers, not people, so one
person on a phone and a laptop counts twice.

## What a stranger can do today

| | Website, no account | Website, account | iPhone app |
|---|---|---|---|
| Guided match, How to Play, Play vs Fritz | yes | yes | yes |
| Private room with a friend | yes | yes | yes |
| Daily Fritz, Puzzle Rush, leaderboards | no: "Sign in to play" | yes | with an account |
| Quick Match | no | yes, if someone else is there | with an account |

So every link we post goes to **Home or `/solo/fritz`**, never to the Daily Fritz page, until signed-out visitors can do something there.

## Channels

The player figures are [Guess]. They exist to compare channels, not to be promised.

| # | Channel | Why it fits | What we post | Cost | Players |
|---|---|---|---|---|---|
| 1 | People you know, and their dominoes tables | The only channel that gives honest phone feedback and a second player | A personal message and a private-room code | your time | 30 to 60 |
| 2 | Dominoes communities: r/dominoes, r/AllFives, BoardGameGeek, Facebook groups, local clubs | They know the scoring. r/dominoes is small, and links to free dominoes sites have been shared there before [Source] | "I built a dominoes opponent that plays for points. Can you beat it?" plus a 20-second clip | your time | 50 to 150 |
| 3 | Show HN | It wants things people can try, ideally with no sign-up [Source]. Play vs Fritz passes | The engineering story: a fair, checkable daily deal and a bot that plays the same rules | one day answering comments | 100 to 400 |
| 4 | Browser-game communities (r/WebGames and similar) | Plays instantly in a browser | Direct link to a game against Fritz | your time | 50 to 250 |
| 5 | Short vertical video | One clever scoring move reads in 10 seconds | Two or three clips a week, all from real games | your time weekly | 50 to 300, very uneven |
| 6 | Sharing the daily result | Free and repeats every day. It is how daily games spread | The built-in share, wording C | 0 once switched on | grows with players |
| 7 | App Store search and featuring | Players search "dominoes" and "dominos" | The final store listing, and a featuring nomination | your time | 100 to 300 in month 1 |
| 8 | Google search | Slow. Worth it after launch | One honest page: "How to score in dominoes (All Fives)" | 1 content PR, after launch | small in month 1 |

**Not now:** paid ads, influencers, Product Hunt, Discord, press. Ads buy visits before we know whether players stay. An empty Discord looks worse than none.

**House rules.** Say you made it. Read each community's rules on the day: they were not confirmed here. Never ask for upvotes. One post per
community, then stay and answer. No claim the game cannot show.

## Launch sequence

Dates assume the current schedule (submit Friday 2027-01-22). Each stage starts only when its gate is met; if one slips, the rest move with it.

| Stage | When | What opens | Gate to start | Stop if |
|---|---|---|---|---|
| 0. Phone test | now to 01-15 | Internal TestFlight: you and named testers | 1.0 (2) uploaded, internal only | A crash, lost progress, or a screen you would not show a friend |
| 1. Quiet website test | 01-11 to 01-22 | The public website, channel 1 only, about 50 people | You are happy with Home and a full game on a phone browser; account emails work | Visitors do not finish games, or the server struggles |
| 2. App review | 01-22 to approval | Nothing new. "Manually release" is selected | Every row in `LAUNCH_V1.md` section 2 | Rejection: fix it, resubmit, and do not announce |
| 3. Launch day | A Tuesday to Thursday, at least 3 weeks after the featuring nomination, no earlier than 02-09 | You press Release, then post channels 2 and 3. Website and App Store together | App approved; spend-day list done; two quiet days on `main` | Rollback or server alarms: stop posting first, then fix |
| 4. Next four weeks | after launch | Channels 4, 5 and 7, one new channel a week | Last week's figures read | The 7-day figure is under 5% |
| 5. Around 1,000 players | when reached | Choose the next feature from the freeze triage | 4 weeks of figures | |

**Why together, not website first.** Most people will open the link on a phone. On launch day they should be able to get the app you are
proud of. The quiet website test still finds the faults early, with few people watching.

**Featuring nomination.** Apple asks for at least 2 weeks on one page and 3 weeks on another, and suggests up to 3 months for wider
consideration [Source]. Use 3 weeks as the minimum: nominating on 2027-01-19 allows 2027-02-09. It costs nothing and may bring nothing.

**Launch day, hour by hour:** `docs/ops/LAUNCH_DAY_RUNBOOK.md`. Add one rule: nothing merges that day except a fix for a broken game.

## What the marketing-ready gate unlocks

Your ruling stands: nothing is paid for until the code is best and the product is fully marketing-ready. This is what the money buys on that day.

| Item | Per month | What breaks without it | Needed at |
|---|---|---|---|
| Render Standard (server) | about $25 [Source] | The free server lags from about 4 live matches at once, and stops for the rest of the month after about 430 live matches [Repo] | Stage 3 |
| Supabase Pro (accounts and data) | $25 [Source] | No automatic daily backups; the database goes read-only at 500 MB [Repo] | Stage 3 |
| Vercel Pro (website) | $20 listed [Source] | The free plan is for non-commercial, personal use only [Source] | Stage 3 |
| **Total** | **about $70** | | |
| Email sender upgrade, paid error alerts, bigger server | +$50 to $110 | Nothing at 1,000 players | Only when its alert fires (`docs/ops/hosting-cost-plan.md` section 10) |
| Ads test | $0 now | Nothing | Only after the 7-day figure holds at 15% |

Games against Fritz run on the player's own device, so a burst of solo players loads the server far less than live matches. That is a
second reason to lead with Fritz.

**"Marketing-ready" means all of these are true:**

- [ ] You approve every main phone screen from screenshots and on your own phone.
- [ ] The two-iPhone test passes (`docs/DEVICE_PASS.md`).
- [ ] Account emails work: sign up, confirm if asked, and reset a password with an outside address. Supabase's built-in sender allows about 2 emails an hour and only to the team, so a free custom sender must be set up **before stage 1** [Repo]. Whether that is already done was not verified.
- [ ] One database backup has been restored successfully.
- [ ] The name "Racehorse Dominoes" has had a trademark check, before any paid or public marketing.
- [ ] A shared daily result looks right in Messages, WhatsApp and X.
- [ ] Somebody reads the support mailbox and player reports every day.

## Decisions

**Decided by the owner, 2027-01-01:**

1. **Dominoes players first.** People who already play for points are the first audience.
2. **Dates.** Submit Friday 2027-01-22. Release by hand after Apple approves. Website and App Store launch together on one day, no earlier than 2027-02-09.
3. **Featuring nomination** ready by 2027-01-19.

**Still open:** is the checklist above your definition of marketing-ready? Recommended: yes, with the three plans bought the day before launch. *Needed before stage 3. No spending before then.*

## Featuring nomination: draft, ready by 2027-01-19

The owner submits it in App Store Connect. Field names and limits were not checked; the screen wins. Nothing has been submitted.

| Item | Draft |
|---|---|
| Name | Racehorse Dominoes 1.0 |
| Type | New app |
| Expected date | 2027-02-09 or later. Update it if approval slips |
| Description | Racehorse Dominoes is dominoes played for points: every tile can score, and the first to the target wins. Each day everyone plays the same best-of-three set against Fritz, our dominoes engine, and compares results on one leaderboard. A coached first game teaches the scoring move by move. There are no ads and no purchases. |
| What is different | The daily deal is the same for everyone, and a commitment published beforehand lets anyone check it was not changed |
| Platforms and price | iPhone, landscape. Free, no in-app purchases |

Before submitting:

- [ ] Engineering: check every sentence against the final build (2027-01-18).
- [ ] Engineering: final screenshots from the iPhone 18 Pro Max and RH iPhone 16e simulators. Keep both simulators.
- [ ] Owner: read the text, add your own line about why you made it, and submit by 2027-01-19.

## Not verified

- Every [Guess] figure. There is no acquisition data yet.
- Community posting rules, and the size of r/AllFives and the Facebook groups.
- Prices came from search summaries. One Vercel page showed a promotional price. Read each checkout page before paying.
- Whether Supabase email confirmation or a custom sender is on.
- How long Apple takes to review.

## Sources

[Render pricing](https://render.com/pricing) ·
[Supabase pricing](https://supabase.com/pricing) ·
[Vercel Hobby plan](https://vercel.com/docs/plans/hobby) ·
[Vercel pricing](https://vercel.com/pricing) ·
[Show HN guidelines](https://news.ycombinator.com/showhn.html) ·
[Apple: getting featured](https://developer.apple.com/app-store/getting-featured/) ·
[Apple: nominate your app](https://developer.apple.com/help/app-store-connect/manage-featuring-nominations/nominate-your-app-for-featuring/) ·
r/dominoes, read through a search summary only
