# Racehorse Dominoes 1.0 (3): owner checklist

Internal TestFlight only. This build carries the new phone screens. It has not been archived or uploaded.

## Do not start until all of these are true

- [ ] The owner approved the screens ("all good").
- [ ] The screen PRs are merged, in the order in `docs/LEAD_STATE.md`.
- [ ] The full CI run on main is green on the exact commit to archive. Commit: `________________________`
- [ ] Home was tested on 1.0 (2), or the owner chose to skip straight to this build.
- [ ] At least 5.5 GB is free on the Mac.

## Claude prepares (no upload)

1. A separate folder pinned to that commit, with the existing private iPhone settings file copied in.
2. Build number 3, set locally. Version stays 1.0.
3. Settings check: tournaments, guest play, guest funnel and review are off; the server is the production one.
4. Install, build and plugin sync, then the offline upload check. Expected: no FAIL line.
5. Archive with the signing already in Xcode. Check the signature, the bundle ID, build 3, and that App, Capacitor and Cordova symbols match.

`scripts/testflightPreflight.sh` fails three Git rows on a pinned build (not on main, build number edited, differs from origin/main). That is expected.
Any other failure stops the work.

## Owner does

Same as last time. Every "stop if" is in `docs/ops/oliver-1.0-2.md`, sections 6 and 8 to 10; read build 3 wherever it says 2.

1. App Store Connect, TestFlight, iOS, Build Uploads: build 3 is not used yet.
2. Xcode, Window, Organizer: pick **Racehorse 1.0 (3)**.
3. Generate the Privacy Report. It should match last time: no tracking, the same 8 data types.
4. **Validate App.** Stop on any error or warning and send a screenshot.
5. **Distribute App**, then **TestFlight Internal Only**. Stop if it does not say internal only.
6. Say "uploaded build 3".

## Phone test (landscape)

Do the list once signed out, then once signed in. Send a screenshot of anything that looks wrong.

| Screen | Look for |
|---|---|
| Home | Header, two cards, the row below and the bottom bar in the same places signed out and in. Nothing jumps while it loads |
| Daily Fritz | Signed out: Game 1 says "Sign in to start". Finished: one gold button, "Today's Leaderboard →", and it opens the leaderboard |
| Play vs Fritz | All choices visible. Start Match works |
| Puzzle Rush | Labels above values. Signed out it says "Sign in to play", **never "Play as guest"** |
| Single Player | Purple title. Both cards fit |
| Quick Match | Signed out it asks you to sign in. Signed in, it never flashes that first |
| Social, Learn | The small Home button works. No Tournaments filter |
| How to Play | All five steps, no cut text. Step 3: both end labels above the tiles |
| Guided match to the end | Victory card: Close does not cover Margin, the lesson shows in full |

Also turn the phone the other way round, and force-quit then reopen (you stay signed in).

## Stop points

No external testers, no public link, no App Review. 1.0 (3) is not the submission build unless the owner says so.
