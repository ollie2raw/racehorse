# Guest play: the iPhone test, for later

**Not ready. Nothing to switch on yet.**

**You cannot do this test on TestFlight 1.0 (4).** It was built with guest play off, and that cannot be changed after building. The test needs a new,
internal-only build with a higher build number and `VITE_ENABLE_GUEST_PLAY=true`. That build is **never** the one you submit.

On 1.0 (4) you can only check that guest play is off: signed out, Home, Daily Fritz and Puzzle Rush never say "Play as guest". If they do, stop and say so.

## Not ready yet

| What | Who |
|---|---|
| Count and SQL (`docs/ops/guest-origin.md`): **done 2027-01-01**, 0 results affected | Done |
| Bot check (captcha): built for the website only (`docs/ops/guest-bot-check.md`). **Do not turn captcha on in Supabase for this test:** the app cannot answer it, so sign-in would stop working | You decide: test without it |
| Safety review before guest sign-ins are switched on | Claude |
| Guest sign-up with email, tried against the real service. The email link opens the website, not the app | Claude |
| Guest result cards say you keep your streak. You do not | Claude |
| A guest who deletes the account must type a long machine-made name | Claude |
| The test build | Claude prepares, you upload |

## On the test day

These act on the **live** service, so they need your clear yes for that window.

1. Supabase → Authentication: allow anonymous sign-ins, and check the sign-in rate limit.
2. Render → the server → Environment: `GUEST_DAILY_PLAY_ENABLED` = `true`.
3. Install the test build. Have a second phone or the website signed in to another account, and an email you have never used here.
4. Afterwards, whatever the result: switch both of the above back off.

## The test

| # | Do this | Expect | Stop if |
|---|---|---|---|
| 1 | Delete the app, install the test build, open it signed out | Home opens; "Play as guest" | You are made to sign in |
| 2 | Daily Fritz → **Play as guest** | The set starts in one tap | Sign-in screen or error |
| 3 | Finish the set | Your result, and **Create account** | You are on the leaderboard |
| 4 | Puzzle Rush: play one run to the end | Your score; "Guest runs are never ranked" | It ranks |
| 5 | Start a game in Play vs Fritz | It starts without asking you to sign in | It asks |
| 6 | Second device: open both leaderboards | Guest on neither; player count unchanged by you | Guest appears |
| 7 | Force-quit, reopen | Still "Guest"; your results are there | Results gone |
| 8 | Account menu → **Create account**, new email. Open the email link, return to the app, force-quit, reopen (sign in if asked) | Your new name; your games are still there | Games gone, or still "Guest" |
| 9 | Open both leaderboards and Home | **Guest results on no board, not in the streak** | Any of them counts |
| 10 | Play a new Puzzle Rush run | This one is on the leaderboard | It is missing |
| 11 | Next day: play Daily Fritz | It ranks; streak does not include the guest day | Guest day counted |
| 12 | Settings → **Delete account**, type your name, **Delete my account** | Signed out; account and results gone | Error, or still there |
| 13 | **Play as guest** again, then Settings → **Delete account** | The guest can delete too | No button, or it fails |
| 14 | Airplane mode, **Play as guest** | A clear error, can retry | Endless spinner |
| 15 | Back online. Render: set `GUEST_DAILY_PLAY_ENABLED` to `false`, wait for the restart, then **Play as guest** on Daily Fritz | "Create a free account to play today's challenge." | The set starts |

For lines 13 to 15, if the menu already says "Guest" before you start the line: **Leave guest session** (tap twice) first.

Send PASS or FAIL per line, with a screenshot of each FAIL. **Any FAIL on 3, 6, 9 or 15 means guest play stays off.** Even after a full pass, turning it
on for everyone is a separate yes from you.
