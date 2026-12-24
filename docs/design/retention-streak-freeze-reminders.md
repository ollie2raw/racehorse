# Retention design: streak freeze and local reminders

Status: proposal, 2026-12-23. **For after the v1 launch** (`docs/LAUNCH_V1.md` section 4: week 5, starting 18 Jan, is the freeze with only P0 fixes, target submit Friday 22 Jan; that file lists push
notifications as OUT). Nothing here ships, is flagged or is registered before then. Docs only: no code, no migration, no flag exists yet.
"Verified" means read in code on `origin/main` a0a08ab5; everything else is a proposal or an estimate.

## 0. What exists today (Verified)

- **A streak is derived, never stored.** `server/src/dailyStreak.ts` (`computeStreak`) walks a set of `YYYY-MM-DD` day keys. One rule
  feeds Home (`homeDailySummary.ts`), the Daily Fritz hub and `/stats` (`puzzleStatsSummary.ts`). Today open does not break a streak: the
  anchor is today if done, else yesterday; if neither, the streak is 0. A missed day therefore resets it to 0 on the next read (true of the plain streak only; with freezes see section 2).
- **A day counts** when there is a completed Daily Puzzle (Puzzle Rush, table `rush_runs`, plus frozen Ladder-era history) or a
  streak-eligible Daily Fritz attempt (`isDailyFritzAttemptStreakEligible`; a rejected or unverified run does not count). Lookback is
  366 days.
- **The day boundary is the Pacific calendar day** (`America/Los_Angeles`, `server/src/shared/pacificDate.ts`), computed with `Intl`, and
  key arithmetic (`shiftDateKey`) is calendar-key based, so it is DST-safe. The client has its own copy, `toPacificDateKey` in `client/src/dailyPuzzle/date.ts`; that duplication already weakens "one place", and Phase 1 should have the client display server-provided day keys rather than compute its own. The clock lesson from #790 (a test that does not depend on the wall clock) applies: day boundaries live in one definition and tests pin the clock.
- **Streaks look like read-only presentation of server rows.** A grep of `server/src` found the daily streak only in Home, stats, social profile and feed code and the Daily Fritz store reads; the rating, ranking and verifier paths matched only the separate online win streak (`computeOnlineCurrentWinStreak`), which this design does not touch. Phase 1 must re-verify this with a test, not rely on this grep.
- **No notification code exists.** Capacitor plugins: core, ios, haptics, preferences, share, own keychain plugin. No push, no
  local-notifications plugin (`docs/ops/app-store-readiness.md`).

## 1. Goals and non-goals

Goals: help a player who already likes the daily set come back to it, without tricking them. Make a missed day forgivable once in a
while, so a streak records habit rather than punishing a flu week.

Non-goals and hard rules:
- No purchases, ads or currency. A freeze is **earned, never bought** (App Review 3.1.1 and 5.3 stay trivially clean).
- No loss-aversion copy ("you will lose your streak"), no countdown pressure, no fake urgency, no guilt, no streak-saving upsell.
- No gambling-style mechanics: no random rewards, no loot, no variable-ratio anything. Freeze earning is a fixed, published rule.
- No leaderboard, rating or ranking effect. Tone stays premium and competitive: quiet, factual, one line.
- No feature is reachable only through a notification (Guideline 4.5.4).

## 2. Streak freeze rules

**Earning (recommendation).** One freeze per 7 consecutive counted days, held up to a cap of 2. Earned days are counted by the same
`computeStreak` day set; no separate counter that could drift. (Numbers are a starting point for the owner, not tuned from data: we have
none.)

**Using.** A freeze fills exactly one missed day, only when a streak of at least 3 would otherwise break, and only the day immediately
before a later counted day (a gap of more than one day is never bridged). A bridge needs a LATER counted day, so after a missed day the streak still reads 0 until the player completes today; the freeze appears retroactively once they do. Between the missed day and that completion the strip shows the plain state (no streak, today open) with no "saved" or "at risk" wording, and the no-loss-aversion rule covers this moment: no copy may hint that a freeze could rescue it. Use is **automatic**: manual "use freeze" adds a button, a
persisted choice, and a decision under pressure, which is the pattern we are avoiding. The UI shows a used freeze as a neutral marker on
the strip ("Rest day, covered").

**What it never does.** It never changes a rating, a leaderboard row, a Daily Fritz verifier result, a score, a rule, or "days played"
counts (`completions`, `completionsThisWeek` stay honest). It only changes the streak figure and best streak.

**Derivation, not mutation (key design choice).** Because streaks are derived, freezes can be too: a pure function
`computeStreakWithFreezes(days, today)` replays history oldest to newest with the fixed rules above and returns the streak, the
freezes held, and which days were covered. Same input, same output, on every read and every device, with **no stored freeze counter, no
double-spend and nothing to reconcile**. Consequence: freeze state costs no table and no migration in Phase 1. The cost is that
changing the rule later re-derives old history; acceptable if the rule is versioned in code and announced, and "grandfathering" is
decided explicitly (decision 3).

**Replay start and cost.** The replay starts at the oldest day in the existing 366-day lookback (`STREAK_LOOKBACK_DAYS`), not the first-ever day; streaks older than that are already capped today, and the display figure inherits that cap. Replaying 366 day keys is trivial CPU, but earning state at the window start would be unknown, so the replay starts with 0 freezes held; a longer lookback would raise the Fritz and Rush read cost and is not proposed. Ambiguities the owner or implementer must fix in the rule before building (recommendation in brackets): does a covered day count toward the next 7 [no, only real completions]; does using a freeze reset the earning counter [no, the counter is real days since the last earned freeze].

**Retroactive effect.** Re-deriving can raise both the current and the best streak for existing players. If the rule is strictly additive (a freeze only adds a covered day, never removes a counted one), no number can fall. Not proven here: the Phase 1 acceptance test must show it over the real history shapes; if any case lowers a streak (for instance because the replay start changes where earning begins), that case must be named and fixed or the owner told before shipping.

**Server authority and idempotency.** Only the server computes it, from rows the verifier already wrote; the client sends nothing about
streaks and cannot ask for one to be extended. Reads are idempotent by construction.

**Day boundary.** One definition: the Pacific calendar day key from `pacificDate.ts`, used by every server path and by the client
only for display. Rules for implementers: no `new Date()` in logic (inject `now`), no instant or timezone arithmetic on day keys, key arithmetic only
(`shiftDateKey`); the spring-forward and fall-back Sundays get named tests. A player outside Pacific time sees a day that ends at a
local time that is not midnight; that is already true today and the copy should say "resets at midnight Pacific" (open question: owner may
prefer per-user local days, which would need a stored timezone and is **not recommended**: it changes today's streaks and invites
travel and clock games).

**Abuse, high level.** Device clock changes cannot matter, because the day is the server's. Multiple devices share one account and one
set of rows, so they cannot double-earn. Freeze earning rides on verified completions only, so it is exactly as hard to farm as a
verified Daily set. Anything stronger is out of scope for a public doc.

## 3. Reminders (iOS local notifications only)

- **Transport.** Local notifications scheduled on the device. No push server, no APNs, no device token, nothing stored server-side. The
  web build gets nothing: no web push in the first or second release.
- **Plugin.** Evaluate `@capacitor/local-notifications` (official, same major as the other Capacitor 8 plugins; adds native code and
  bundle size, both to be measured against the ratchet). Fallback if rejected: none; ship without reminders. Not verified: plugin version
  compatibility with the pinned Capacitor, iOS 16.4 behaviour, bundle cost.
- **Permission timing.** Never on first launch. Ask once, from a Settings row or a soft in-app card **after the player's first completed
  Daily Fritz**, with plain wording ("A daily reminder at a time you choose. You can turn it off any time."). If declined, never re-ask
  automatically; Settings shows the iOS state and a link to system settings.
- **Cadence and copy.** At most one reminder per day, at a player-chosen time (default none until they choose), and none if today's set
  is already done (the schedule is rebuilt when the app is opened and after a completion). Quiet hours: no delivery between 21:00 and
  08:00 local, and the picker cannot choose inside them. Copy is neutral and about today's set ("Today's Daily Fritz is ready."), never
  about a streak at risk. Frequency never escalates; ignoring a reminder never produces another.
- **Stored on the device only:** enabled flag, chosen time, last-scheduled marker, in `@capacitor/preferences`. Not synced, not sent.
- **Off switch.** In-app Settings toggle that cancels all pending notifications immediately; deleting the app or account clears it.
- **App Review.** 4.5.4 (notifications must not be required, not used for ads or promotion, and need an opt-in): opt-in, in-app off
  switch, no marketing content, nothing is only reachable by notification. 5.1.1 (data collection): none collected. The review notes
  should say reminders are optional and local. The permission string needs only the system prompt; check whether Apple requires a usage
  description for local notifications (Not verified). `LAUNCH_V1.md` says push is OUT: this adds local notifications, which is a scope
  change for after launch and must update that file, `docs/ops/app-store-readiness.md` (lines 47-48 say there is no push plugin; line 165) and the privacy-manifest tripwire test `client/scripts/privacyManifest.test.ts`.
- **App Privacy label.** Expected **no change**, not verified: nothing leaves the device, but the labels are still an open item (`app-store-readiness.md` section 2; `LAUNCH_V1.md` R4 and O8, the Coarse Location decision). If analytics events in section 5 are added, the existing
  Product Interaction/Analytics line already covers them.

## 4. Data model sketch (prose, no SQL)

| Piece | Where | Phase | Tier |
|---|---|---|---|
| Freeze derivation function, covered-day markers in the daily-summary and stats responses | Server code, response fields only; no storage | 1 | **C** (changes a number shown on profiles, stats and Home; server rules; owner reads, never auto-merged) |
| Strip and profile display of covered days, "resets at midnight Pacific" copy | Client only | 1 | B |
| Reminder preferences (enabled, time, last scheduled) | Device Preferences only | 2 | B (client-only; adds a native plugin, so owner reads the PR) |
| Manual use or a per-user timezone, if ever chosen | A table or profile column, which means a migration owner-applied | later, not recommended | **C**, applied by the owner |

Kill switches (to register in `server/src/envSchema.ts` when built, not now): `STREAK_FREEZE_ENABLED` (server; off returns the current
plain streak and no covered days) and a client `VITE_ENABLE_DAILY_REMINDERS` (default off; off hides the setting and cancels pending
notifications on next launch). Rollback: flip the flag; because nothing is stored, turning freezes off simply re-derives the plain
streak, so no data repair is needed.

## 5. Analytics (existing PostHog posture)

Coarse events only, no new identifiers: `reminder_enabled`, `reminder_disabled`, `streak_freeze_applied` (count only). Owner rulings (2026-12-23):
no consent banner in v1, Settings opt-out queued post-launch, **policy wording precedes enabling any new event**, so these ship dark and
turn on only after the Privacy text names them. `docs/analytics/onboarding-funnel.md` does not exist on `main` at this commit, so there
is nothing to cross-reference yet. We make no retention-lift claim; success is measured after launch against a baseline we do not yet
have.

## 6. Phased plan

| Phase | Work | Size | Tier | Depends on | Acceptance (clock-pinned, far-future dates) |
|---|---|---|---|---|---|
| 0 | Owner decisions below; update `LAUNCH_V1.md` OUT list wording | S | A | v1 shipped | decisions recorded |
| 1 | Pure `computeStreakWithFreezes`, response fields, flag, strip marker, copy | M | C (server) + B (client) | 0 | earn at 7; cap 2; never bridge a 2-day gap; bridge needs streak >= 3; spring-forward and fall-back Sundays; `now` injected, no wall clock; flag off equals today's output byte for byte; ratings, leaderboards and verifier untouched (existing tests unchanged) |
| 2 | Local reminders: plugin, Settings, post-first-Daily prompt, quiet hours | M | B | 0; plugin evaluation | prompt never on first launch; max one per day; none after completion; off cancels all; works with permission denied; Playwright x10 on the Settings flow |
| 3 | Analytics events behind policy wording | S | A/B | policy wording PR merged first | events absent until flag on |
| 4 | Real-device TestFlight check of reminders | S | owner | 2 | owner pass on a real device; there is no CI substitute |

## 7. Decisions needed from the owner

1. Build this at all after launch? Recommend: yes, Phase 1 only first, measure, then Phase 2.
2. Earning rule: 1 per 7 days, cap 2, automatic use only? Recommend: yes.
3. When the rule ships, do existing players get their history re-derived (some streaks grow)? Recommend: yes, because it is consistent and needs no migration; announce it.
4. Keep the Pacific-midnight day for everyone? Recommend: yes, say so in copy.
5. Allow iOS local reminders despite the launch OUT list? Recommend: yes after v1, opt-in only.

## 8. Risks and reasons not to build

- Freezes change a number players already see; a bug is visible on profiles. Mitigation: pure function, flag, Tier C review.
- Re-derivation can raise old streaks unexpectedly (decision 3).
- Pacific midnight is awkward outside the Americas and may feel arbitrary; this exists today, freezes do not fix it.
- Reminders are the likeliest source of annoyance and of review friction; the cap, quiet hours and opt-in are the mitigation.
- Plugin cost: bundle headroom was about 20 B at launch (`LAUNCH_V1.md` E5); a native plugin adds JS glue and needs a BASELINE or a split.
- **Do not build if:** post-launch data shows the Daily set is not what returning players use, if the plugin cannot fit the bundle
  without cutting a feature, if Apple flags the notification use in review, or if the owner would rather keep the streak strictly
  unforgiving as part of the competitive identity.
