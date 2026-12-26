# Tournament readiness audit, 2026-12-23

Audit lane, queue item 9. Scope: the player-facing tournament flow, end to end, against the fake tournament backend
(`client/e2e/tournament-backend/`), plus the client unit and component tests. Nothing here ran against a real database,
a real server or production. The tournaments flag (`VITE_ENABLE_TOURNAMENTS`) was not enabled anywhere; the e2e config sets it
only inside its own throwaway dev server.

Base: `origin/main` at `81e0aa3c`. Branch `audit/tournament-readiness-2026-12-23`.

## 1. Verdict

**v1 (App Store build): not applicable. Tournaments are OUT.** `docs/LAUNCH_V1.md` lists them as OUT (section 1, the iOS build has
`VITE_ENABLE_TOURNAMENTS=false`, no tab, no entry point; a direct route says "Tournaments are unavailable right now"; section 3 lists
tournaments under "Not blockers"; R9 says the store text must not mention them). Nothing in this audit changes that.

**First live event (6 pm / 9 pm Eastern, free Render): ready after these steps. None of them is client code.**

1. The manual rows of `docs/ops/tournament-launch-qa.md` on the dev Supabase project (the fake backend cannot prove the real engine).
2. The owner-run hard gates in `docs/ops/tournament-launch/README.md` (UptimeRobot on `/ping`, pre-warm before 18:00 and 21:00 ET).
3. If guest play is ever switched on before tournaments, finding F-05 (guest sees "Register") must be fixed first. With guest play
   off, as in v1, it cannot be reached.

The client flow itself held up: 23 of 23 real-app journeys green, 73 of 73 phone-layout specs green, 272 of 272 tournament
component and unit tests green in five time zones (and, after this PR, in four locales). **No P0 and no P1 client defect is open.**
Every finding below is P2 (queued, not started) except the test-hardening items, which are fixed in this PR.

## 2. Findings

Severity follows the launch triage in `CLAUDE.md` (P0 blocks v1, P1 only if under a day and in scope, P2 queued). "Reproduced by"
is a spec or a component test, never production.

| Id | Surface | Scenario | Observed | Reproduced by | Sev | Tier | Status |
|---|---|---|---|---|---|---|---|
| F-01 | Component tests | Machine locale is not US English (en-GB, de-DE, ja-JP) | 8 tests in 3 files fail ("20:00 EDT" instead of "8:00 PM EDT"); they pass only because CI is en-US | `LC_ALL=en_GB.UTF-8 LANG=en_GB.UTF-8 npx vitest run src/tournament` from `client/`: 8 failed, 264 passed on `81e0aa3c`; 272 passed after the fix | P2 (test hygiene, a wall-clock class bug) | A | **Fixed in this PR** (`client/src/test/setup.ts` pins the default formatting locale for tests) |
| F-02 | e2e `tournament-e2e-live-event` (first journey) | The expected card time is computed from the test's own clock one request after the backend seeded the event | Fails when the minute rolls over between the two (the spec said "start on a whole minute" but nothing made it so) | The old spec run against the old backend with a pinned clock expectation fails: the card shows the real-time value, not the pinned one (evidence in the PR) | P2 (flake) | A | **Fixed in this PR** (backend clock pin, spec pins a whole minute) |
| F-03 | e2e `tournament-e2e-card-layout` | The two events read "Today", "Tomorrow" or a weekday name depending on the hour the suite runs (the class of #789 and #790) | Layout of the longest reading ("Tomorrow · 12:30 AM EDT") was only ever checked when the suite happened to run late | New cases pin the backend clock to afternoon EDT, 22:30 EDT and 23:30 EST; all pass at nine sizes | P2 (coverage hole) | A | **Fixed in this PR** (3 clocks x 9 sizes, now including 844x390, 667x375, 932x430, 390x844) |
| F-04 | Hub, "Today / Tomorrow" label | The device is in a zone whose day is 23 or 25 hours long (US DST change), in the one hour before local midnight (spring) or after it (autumn) | Spring: Saturday 23:30 EST, the Sunday event reads "Sunday" and the Monday event reads "Tomorrow". Autumn: Sunday 00:30 EDT, the Monday event reads "Monday" instead of "Tomorrow". The label adds 24 hours instead of one calendar day (`formatEventDay` in `tournamentTime.ts`) | A scratch component test with `now = 2037-03-08T04:30Z` and `2037-11-01T04:30Z`, zone `America/New_York`, failed both ways (not committed: it is red until fixed) | P2 (a wrong label for one hour a year; the time and the zone are right) | B | Queued. Next occurrence is 2027-03-14, after launch. Fix is a few lines: derive "tomorrow" from the calendar date, not `now + 24h` |
| F-05 | Hub, signed-in check | Guest play on (anonymous Supabase session) and tournaments on | The hub treats a guest as signed in (any auth user id) and shows Register. The server correctly refuses guests (`account_required`, 403), but `registrationErrorCopy` and `fritzCupErrorCopy` have no case for it, so the player reads "Couldn't update your registration. Try again." | Code read (`routes/tournamentRoutes.tsx` identity, `tournamentErrorCopy.ts`, server `tournamentAuth.ts`); both flags are off in v1 so it cannot happen today | P2 now; **P1 the day guest play and tournaments are both on** | B | Queued. Fix: map `account_required` to "Create an account to join Live Events" and show "Create an account" instead of Register for a guest |
| F-06 | Waiting room and "How it works" copy | A registered player in the lobby between registration close and start | Lobby says "Bracket locks at registration close. Round 1 begins at lock." The server builds the bracket at close (2 minutes before the start) but round 1 begins at the scheduled start; the hub's own "Bracket set · starts in ..." card says so. "How it works" says the field is seeded "when the event starts" | Code read (`TournamentBracketScreen.tsx` waiting room, `TournamentHubInfo.tsx`, server `closeRegistrationAndStart` and the `scheduled_start` gate in `engine.ts`) | P2 (a 2-minute imprecision in copy; no false promise about prizes or ratings) | B | Queued |
| F-07 | Hub registration errors | Full or closed refusal | The error shows, but the card keeps its Register button until the next poll, boundary or socket push; offline is the generic "Couldn't update your registration" (no "connection" wording) | `tournament-e2e-live-event` "registration closed, an overlapping entry, and a full field" shows the words; the stale button is from `useTournament.register` (throws before `refresh`) | P2 | B | Queued |
| F-08 | Result screen | A viewer with no personal outcome (shared link, signed out) | Kicker and headline both read "Tournament Complete"; "Your Finish" shows a dash | `TournamentResultScreen.tsx`, rendering with `myOutcome` and `yourPlacement` null | P2 | B | Queued |
| F-09 | CI | Which tournament checks gate a PR | The six `tournament-e2e-*` specs (23 tests) are excluded from the blocking `chromium` project and no workflow runs `TOURNAMENT_E2E=1`; `tournament-hub-mobile` skips unless `VITE_ENABLE_TOURNAMENTS=true`, which CI does not set. So a tournament UI regression is caught only by unit tests and `tournament-bracket-layout` | `grep` of `.github/workflows` and `playwright.config.ts` | P2 (tournaments are hidden; becomes P1 the week before the first event) | A | Owner decision (section 5): add one non-blocking or nightly job |
| F-10 | Accessibility | Focus, 44 px targets, contrast | 44 px targets and no overflow are asserted and green at 390x844 and 320x640 (hub, bracket, result, HUD) and, from this PR, the hub cards clip nothing at the four short and small sizes. Status text uses `aria-live`; the check mark and trophy glyphs are `aria-hidden` and the words carry the meaning. **Contrast ratios and keyboard focus order were not measured** | `tournament-hub-mobile`, `tournament-play-mobile`, `tournament-e2e-card-layout` | n/a | | Not verified (section 6) |

### Checked and found sound

- Schedule time: every event time carries a zone abbreviation; the hub shows the viewer's own zone; Eastern 6 pm and 9 pm read
  correctly for New York, Chicago, UTC and Tokyo (`tournamentTime.test.ts`); the cadence comment and migration
  (`2026-10-31_tournament_live_event_times_eastern.sql`) agree with the client comment.
- Rollover: "Today / Tomorrow" at UTC midnight and local midnight is correct away from a DST change (`tournamentTime.test.ts`, and the
  three pinned clocks in `tournament-e2e-card-layout`). The app reads server time (`serverNow`), not the device clock, so a wrong
  phone clock cannot move a countdown (`tournamentClock.test.ts`, `bracketTerminal.clock.test.ts`).
- Card states: not open, open, full, registered, closed, bracket set, starting, ready, in match, advanced, eliminated, champion,
  cancelled, finished (`hubCardState.test.ts`, `TournamentHubScreen.test.tsx`). Registration copy matches the server: opens 12 hours
  before, closes 2 minutes before, 8 players, 3 rounds, first to 30, ready window 2 minutes (`TournamentHubInfo.tsx` header, server
  `matchDispatch.ts`, the cadence migration).
- Errors: closed, full, overlapping (names the other event in local time), signed out ("Sign in to register"), network. Join is
  never automatic, including after a foreground return (`tournament-e2e-live-event`).
- Results: win, loss, forfeit, missed turns, no-show, bye, administrative, Fritz-simulated each have their own words and a match
  nobody played is never called a win or a loss (`tournamentOutcomeCopy.ts`). There is no "disqualified" state in the product; an
  administrative decision reads "Advanced by rule" or "Decided by rule".
- Claims: no prize, rating or reward wording anywhere in the tournament screens (searched `client/src/tournament`).
- Empty states: no events ("No Live Event is scheduled right now", with Retry when nothing else is on the page), load failure
  ("Couldn't load Live Events", Retry), flag off ("Tournaments are unavailable right now"), no players ("Fritz fills open seats").
- Reconnect and refresh mid-round: foreground recovery, re-attach and "a joined match is restored automatically"
  (`tournament-e2e-live-event`, `useTournamentAttachFlow.recovery.test.ts`).
- Short screens: the match HUD at 844x390 and 667x375 (native and mobile web), the hub cards at 844x390, 667x375, 932x430, 390x844,
  375x667, 768x1024, 977x700, 1100x800, 1280x800.

## 3. Wall-clock audit

Every tournament spec and test, by what it depends on. "Pinned" means the result cannot change with the hour, the zone or the locale.

| Test | Depends on | Result |
|---|---|---|
| `tournamentTime.test.ts`, `TournamentHubScreen.test.tsx`, `TournamentHubInfo.test.tsx`, `tournamentPlayScreens.test.tsx`, `hubCardState.test.ts`, `tournamentClock.test.ts`, `bracketTerminal.clock.test.ts`, `tournamentMatchClock.test.tsx` | Fixed 2026 instants, fixed zones | Pinned for time and zone. Passed in UTC, Pacific/Auckland, America/Los_Angeles, Asia/Kolkata and Pacific/Kiritimati (310 tests each). **Locale was not pinned: F-01, fixed** |
| `tournamentHubCopy.test.ts`, `tournamentHistory.test.tsx` | Fixed instants and zones, default locale | Same as above; fixed by the locale pin |
| `useTournament.my.test.ts`, `tournamentAnalytics.test.ts`, `tournamentConnectionHooks.test.ts`, `useTournamentAttachFlow.recovery.test.ts` | Fake timers started at the real "now", offsets relative | No formatted date or day label is asserted, so the hour does not matter. Not changed |
| `tournament-bracket-layout.spec.ts` (result screen) | `page.clock.setFixedTime`, `timezoneId: 'UTC'` | Pinned (#789) |
| `tournament-hub-mobile.spec.ts`, `tournament-play-mobile.spec.ts` | Fixture `serverNow` of 2026-09-25 / harness `Date.now()`; machine time zone | Layout only, no day label asserted; hub fixture is read through the server clock. Left as is; they skip without the flag |
| `tournament-e2e-live-event.spec.ts` (first journey) | The real clock plus a minute boundary | **F-02, fixed** (pinned backend clock, whole minute) |
| `tournament-e2e-card-layout.spec.ts` | The real clock decided "Today" or "Tomorrow" | **F-03, fixed** (three pinned clocks) |
| Other `tournament-e2e-*` specs | Relative offsets only (`startsInMin`), no label asserted; zone pinned to America/New_York by the project | No change needed |
| Fake backend | `Date.now()` in 18 places | Now one `now()` that a spec can pin with `nowIso` on reset; default is the real clock, so older journeys behave as before |

Not covered by any test (so not yet failing, but real): the DST day-length case, F-04.

## 4. Tier C / server list (documented, not built)

Written so the owner can read it in five minutes. No server defect was confirmed in this audit: the fake backend cannot exercise the
real engine, and the real one was not run. These are risks and unverified items, each with how to look and what a minimal fix would
be. None is started.

| Id | What | How to check | Minimal fix if it is a defect | Kill switch / rollback |
|---|---|---|---|---|
| S-01 | **Free Render hosting.** The orchestrator opens, closes, starts and dispatches on a 30 s tick and runs every turn clock in memory; a sleeping or starved process means events that do not open and clocks that run late. Accepted by the owner on 2026-10-31. | After idle, time `/ping`; compare to the 2-minute registration close. The runbook has the pre-warm steps. | None in code. Owner decision: move to always-on before the first event if the pre-warm rehearsal is slow | `TOURNAMENTS_ENABLED` (server), `VITE_ENABLE_TOURNAMENTS` (client) **Ruled 2026-12-24: stay on free Render with the pre-warm (SPEND GATE).** |
| S-02 | **Crash takeover delay.** After a crash (not a deploy) the lease is taken over only when it expires, up to 120 s; a 6 pm event could open late. | Dev project: kill the process, watch `/health` and the event open time. | Lower the lease TTL within its existing clamp | `TOURNAMENT_ORCHESTRATOR_LEASE_TTL_MS` (exists), `TOURNAMENT_SCHEDULER_ENABLED` |
| S-03 | **Flag typo goes quiet.** `TOURNAMENTS_ENABLED` is on only when exactly `true`; `1` or `TRUE` is silently off, and the hub then says "unavailable". On launch day that looks like a client bug. | After flipping it, read the `features` field of `GET /api/tournaments/upcoming` (read-only). | Log the parsed value of each tournament flag once at boot | None needed (read-only log) |
| S-04 | **Registration at the last seat.** The hub shows "Full" from a count that is read separately from the write. Whether two people can take the eighth seat at the same instant is decided by the database function, which this audit did not run. | `scripts/tournament-db-verify.sh` on a local PostgreSQL (already in the QA matrix); add a concurrent-registration case if it is not there. Dev project only, owner approval for any database access. | If the function does not serialise, make the capacity check and the insert one statement | Migration plus the existing server flag; needs the owner |
| S-05 | **Cadence across a DST change.** The seed builds each slot from a local Eastern date and time, so 6 pm stays 6 pm; the first change after launch is 2027-03-14. | Dev project: call the seed function for a window crossing that date and read the stored UTC instants (read-only result). | None expected | None; read-only check |
| S-06 | **Flaky `tournamentTurnClock.test.ts`** (LEAD_STATE follow-up). The turn-clock tests had three failures in two unrelated PRs. | Already queued. | Test-only | n/a |
| S-07 | **Guest refusal copy.** The server answers `account_required`; the client has no words for it (F-05). | Client-only, listed here so the pair is not forgotten. | Client copy | n/a |

## 5. Owner decisions

1. **CI coverage (F-09).** Run the six `tournament-e2e-*` specs and `tournament-hub-mobile` (with the flag) in the nightly or main-only
   run, non-blocking at first? Cost: about 2 minutes of one runner. Recommended: yes, before the first event, not before v1.
2. **Pre-warm versus always-on (S-01).** Ruled 2026-12-24 (SPEND GATE): keep Render Free with the manual pre-warm; no paid plan. Not an open decision.
3. **P2 copy and label fixes (F-04, F-06, F-07, F-08).** One small Tier B PR after v1 ships, or leave them until the week before the
   first event. F-05 must ride with any decision to turn guest play on.

## 6. Not verified

- Anything against a real database, the real engine, or the real server. The fake backend replays what the server sends; it does not
  prove the bracket, dispatch, turn clock or recovery, which the server suite and the manual QA rows cover.
- Real devices. All layout evidence is desktop Chromium at phone sizes.
- Colour contrast ratios and keyboard focus order on the tournament screens.
- 12-hour versus 24-hour display on a real 24-hour-locale phone (the component tests now pin English; the app itself prints the
  device's own locale, which is intended).
- The Today and Tomorrow label in a zone with a half-hour offset around local midnight (India was run in the unit suite; no
  half-hour case is asserted for the label itself).
