# First minute to next day: audit and beta plan

Audited 2027-01-02 by reading the code on `main` (`24ef1c2d`). Nothing here was sent, posted or switched on, and PostHog itself was not opened.

## The answer first

**We cannot measure the beta yet.** A new visitor without an account can play a guided match or a game against Fritz. Neither sends a
"started" or "finished" event. Only Daily Fritz, Puzzle Rush and multiplayer do, and the two dailies need an account. So
`LAUNCH_PLAN.md`'s headline number (people who finish a first game) would read close to zero however well it goes. Fix this before inviting anyone.

## The path, step by step

| Step | What happens today | Measured? | Gap |
|---|---|---|---|
| Opens the site or app | Home, with a guided match offered to anyone who looks new | `session_start`, web or iOS | None |
| First minute | Taps the guided match, How to Play, a daily, or leaves | No | Nobody can say which door people use |
| Guided match | Coached game, then an offer of a first real game | No | No start, finish, or point where people quit |
| First real game | Straight in from the result, or from the Home card | No | **The most important missing number** |
| Daily | "Sign in to play" when signed out | `game_opened`, `game_completed` once signed in | Cannot see how many hit the sign-in wall and left |
| Account | Offered on result cards, the dailies and the top bar | Built but switched off | Cannot see which offer works |
| Next day | The streak on Home | Computed from `session_start` | An open is not a play. Count games |

**Nothing invites anyone back.** There are no reminders, by choice. A new player who wins, closes the page and has no account leaves with no
reason to return tomorrow beyond memory. Before adding anything, measure it; the cheapest first try is one line on the first-win screen saying
when tomorrow's set opens.

## Tracking to add, smallest useful set

| Event | Detail sent | Answers |
|---|---|---|
| `game_opened`, `game_completed` with mode `guided` | mode | Do people finish the lesson? |
| `game_opened`, `game_completed` with mode `vs_fritz` | mode | Do they finish a real game? |
| `game_opened`, `game_completed` with mode `ghost` | mode | Do players who unlock their ghost keep playing? |
| `sign_in_wall_seen` | which daily | How many stop at the wall? |
| Turn on the five onboarding events already built | as documented | Lesson and sign-up steps |

Rules that stay: no names, ids, emails, scores or tiles; a finished game counts once however many times the screen redraws; a rematch is a
second game; failures never touch the game. A page refresh in the middle of a game against Fritz deals a new one, so it counts as a second start:
judge by people, not by number of starts.

**Privacy.** The live policy text already covers games opened and completed, learning steps, the guided match and account creation, so the
game rows and the three lesson events need no new wording. The two sign-up events also send whether the person was a guest, which the policy names only
when guest play is on: before they are switched on, stop sending that detail while guest play is off, or add it to the policy. `sign_in_wall_seen` is **not** covered by that list: add it only with a policy edit, or leave it out.
Recommended: leave it out of the beta. Four documents still say the onboarding events must wait for wording (`FREEZE_TRIAGE_2027-01-01.md`, `analytics/onboarding-funnel.md`,
`ops/app-privacy-crosscheck-2026-12-24.md`, `ops/submission-day-runbook.md`). They are out of date, except for that one detail. The freeze triage also says the
events already shipped are enough to count first games; this audit shows they are not. Turning the onboarding events on before launch reverses its ruling,
so it needs the owner's yes. The App Store privacy answers must still be
re-read before the switch goes on in an app build.

## The dashboard: one page, six tiles

Built by hand in PostHog by the owner, about 30 minutes, after the events are live. Every tile: unique people, split by web and iOS, our own
devices excluded, beta dates only.

1. **First game:** opened the app, started any game, finished any game.
2. **Lesson to real game:** guided started, guided finished, `vs_fritz` started, `vs_fritz` finished.
3. **Daily habit:** people finishing a daily, per day.
4. **Came back:** first finished game, then any finished game on days 1, 3 and 7.
5. **Account:** sign-up submitted, sign-up completed.
6. **Where they start:** first `game_opened` per person, by mode.

**Two cautions.** A person on two devices counts twice until they sign in. And browsers with tracking blocked never appear, so compare against the
number invited and the written answers, never against the dashboard alone.

**Leaving ourselves out.** There is no way to mark our own devices today. Smallest honest fix: list our own analytics ids in the PostHog
project's internal-users filter. That is an owner step and needs no code.

## Finding 50 to 100 players

They should be **people who already play dominoes for points**. Friends who have never played test the lesson, not the game: keep them to ten at most.

**The plan must work without a big personal list.** How many people the owner can invite is not confirmed, so no single group is relied on.

| Group | If the owner knows 40 | If the owner knows 10 | How |
|---|---|---|---|
| Dominoes players the owner knows | 20 to 25 | 5 to 8 | Personal message |
| People they bring | 10 to 15 | 5 to 8 | Each tester is asked for one opponent, with a private-room code |
| Online dominoes groups | 20 to 50 | 30 to 60 | One post each: 2 to 3 groups, or 4 to 6 with a short list |
| Clubs, senior centres, domino leagues, cafes | 0 to 10 | 10 to 20 | The owner asks the organiser; a printed card with the address |
| Never played before | up to 10 | up to 10 | Personal message. Counted apart |

These are guesses. Nobody is paid and no advert is bought.

**This replaces stage 1 of `LAUNCH_PLAN.md`** (01-11 to 01-22, people the owner knows only). Keep the two largest groups unposted for launch day. A group used in
the beta gets no second launch post unless its moderator agrees.

**Check the count, not the hope.**

| Date | Target | If short |
|---|---|---|
| 01-22 | 20 people have said yes | Post in the first two groups on 01-27, the first open day |
| 01-29 | 20 opened it | Post in the next two groups; ask two clubs |
| 01-31 | 35 opened it | Every tester is asked again for one opponent |
| 02-05 | 50 opened it | No verdict. Extend one week, once |

**To do before 01-22:** list the groups and read each one's posting rules; ask each moderator; make the 20-second clip, since posts with a picture of
play do better than a bare link [guess]. Group members should land on a game they can play at once. Without guest daily play that is Fritz, not a daily.

Ten people on 01-25 and 01-26. Fix what breaks. Everyone else from 01-27.

**Website or app?** The website for everyone: no install, and it works today. Invite up to 20 iPhone owners to TestFlight as well. Outside testers
need Apple's beta review and a public link, so the "internal only" build cannot be used for them. Start that step by 01-18.

**One fixed time.** Ask everyone to come at the same hour twice, for example Wednesday and Sunday at 6pm Pacific. Otherwise Quick Match will look empty. Tell people that in advance.

### Invitation: draft, not sent

> Hi! I've built a dominoes game where every tile can score, and I'd love a few real players to try to break it before it launches.
>
> It's free, there are no ads, and it works in your browser. Turn your phone sideways: **playracehorse.com**
>
> Play one game against Fritz, the computer. If you like it, make a free account and try the daily set: everyone in the world gets the same tiles.
>
> Please be blunt. If something is confusing, slow or wrong, that is exactly what I need to hear. I'll ask you five quick questions after a week.

### For a dominoes group: draft, not sent

> I made a free dominoes game played for points (score when the open ends add up to a multiple of five), and I'm looking for people who really know the game.
> There's a computer opponent called Fritz, and a daily set where everyone gets the same tiles. No ads, nothing to buy, no account needed to play Fritz.
> I'm the developer. I'd like to know where the scoring or the play feels wrong to you.

Check both against the final build before sending.

## What we ask

**After the first game** (one message, one question): "What nearly made you stop?"

**After seven days** (five questions, a free form, no names needed):

1. How would you feel if you could no longer play Racehorse? Very disappointed / somewhat / not at all.
2. What did you come back for? If you did not come back, why not?
3. How did placing tiles feel? Good / fine / slow / fiddly / confusing.
4. Was any score or result wrong? Tell us what happened.
5. Who would you play this with?

Keep answers in a private sheet, never in this public repository. Delete names and contact details 30 days after the beta.

**Reading it.** Each morning: crashes and wrong results first, fixed the same day. Everything else waits for a weekly batch. A change needs three
people saying the same thing, or one wrong result. Pass and fail numbers are in `ESTABLISHED_LAUNCH.md`.

## In order

1. Add the six game events: started and finished, for guided, Fritz and ghost (#974).
2. Settle the guest detail in the two sign-up events. Then the owner decides on the onboarding events, marks our own devices and builds the six tiles.
3. Owner: confirm account emails reach an outside address. The built-in sender reaches only our own team, so no
   outside tester would get an email until a custom sender is set up.
4. Ten people, 01-25 and 01-26.
5. Everyone else, from 01-27.

## Not verified

Whether production has a PostHog key and is receiving events; whether custom email sending is set up; how any community treats such a post;
current TestFlight rules. No device was used for this audit.
