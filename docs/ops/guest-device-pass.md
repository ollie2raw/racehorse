# Guest play: phone test script

Guest play is **off** everywhere. This is the script for the day the owner chooses to test it. Part B is not needed for 1.0 (3) or for launch.

## Part A: prove it is off (on 1.0 (3))

Signed out, on the phone: Home, Daily Fritz and Puzzle Rush must never show "Play as guest". The Daily Fritz and Puzzle Rush screens say "Sign in to play".
If "Play as guest" appears anywhere, stop and report it.

## Before part B can start

All of these, in this order. The database and dashboard steps are the owner's.

1. #950 is merged and live.
2. `docs/ops/guest-origin-count.sql` was run and the numbers were sent to Claude. If `from_accounts` is not 0, talk before the next step.
3. `supabase/migrations/2027-01-01_daily_guest_origin.sql` is applied. The earlier guest migration, `2026-11-02_guest_play_g2b.sql`, must already be there.
4. Anonymous sign-ins are on in Supabase, with a captcha and the sign-in limit reviewed (`docs/guest-play-design.md`, step G0). The captcha must work inside
   the iPhone app.
5. A separate internal test build with guest play on. **Never the build that is submitted.**
6. `GUEST_DAILY_PLAY_ENABLED=true` on Render, only for the length of the test.

**Owner decision on that day:** steps 4 and 6 act on the live server, because the iPhone app only talks to the live server. No public screen shows a guest
button, but it is still a real switch on production, so it needs a clear yes for that test window. Turn step 6 off again when the test ends.

## Part B: the test

Use a new email you own and have never used in Racehorse. Write PASS or FAIL for each line. Screen-record lines 4 to 9.

| # | Do this | Must happen |
|---|---|---|
| 1 | Delete the app, install the test build, stay signed out | Home opens, no sign-in wall |
| 2 | Daily Fritz, tap **Play as guest** | The set starts with one tap |
| 3 | Finish the set | You see your own result. It is not on the leaderboard |
| 4 | Puzzle Rush, start a run, finish it | You see your score, and the note "Guest runs are never ranked" |
| 5 | On a second phone or the website, signed in to another account, open both leaderboards | The guest is on neither. The player count did not go up |
| 6 | Force-quit the app and reopen | You are still the same guest |
| 7 | Tap **Create free account**, use the new email, confirm it from your mail app | You come back signed in, with a name you chose |
| 8 | Open both leaderboards again, and Home | **The guest results are still on no leaderboard, and the streak does not count them.** This line matters most |
| 9 | Play one new Puzzle Rush run with the account | This one appears on the leaderboard |
| 10 | Next day: play Daily Fritz with the account | It ranks. The streak does not include the guest day |
| 11 | Sign out, turn off Wi-Fi and mobile data, tap **Play as guest** | A clear error and a way to try again, no endless spinner |
| 12 | Set `GUEST_DAILY_PLAY_ENABLED` back to off, then try to start as a new guest | Refused, with a request to create an account. Old guest results stay off the boards |
| 13 | Delete the test account in Settings | It is gone, with its plays |

**Any FAIL on lines 3, 5, 8 or 12 means guest play stays off.** Turn step 6 off and report it.

## After a full pass

The owner says yes or no to turning guest play on for everyone. Until then all three switches stay off.
