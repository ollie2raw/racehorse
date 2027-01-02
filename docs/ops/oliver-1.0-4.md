# Racehorse Dominoes 1.0 (4): owner checklist

**Replaced by 1.0 (5), 2027-01-01: see `docs/ops/oliver-1.0-5.md`. Do not upload 1.0 (4).**

Internal TestFlight only. This build carries the polish you approved on 2027-01-01. Built from `cc6a79cb`. Claude did not upload it.

## You do

1. App Store Connect, TestFlight, iOS, Build Uploads: check that build 4 is not used yet.
2. Xcode, Window, Organizer: pick **Racehorse 1.0 (4)**.
3. Generate the Privacy Report. It should match last time: no tracking, the same 8 data types.
4. **Validate App.** Stop on any error or warning and send a screenshot.
5. **Distribute App**, then **TestFlight Internal Only**. Stop if it does not say internal only.
6. Say "uploaded build 4".

More detail, if a screen looks different: `docs/ops/oliver-1.0-2.md`, sections 8 to 10. Read build 4 wherever it says 2.

## Phone test (landscape)

Once signed out, then once signed in. Send a screenshot of anything that looks wrong.

| Screen | Look for |
|---|---|
| Every inside screen | White title, small Home button, no top menu bar |
| Home | Signed in: seven day dots (Mo Tu We Th Fr Sa Su) inside one row. Signed out: the Guided row. Nothing jumps |
| Play vs Fritz | The page colour follows the difficulty: green, blue, gold, purple. No cut text |
| Ghost Mode | Cyan, never purple |
| Single Player, Learn | Each card has its own button colour |
| Daily Fritz | Always gold |
| Social | Names and scores whole. "Longest Streak" is not cut |
| Settings | Update Password is fully on screen |
| Rating History, Profile | Easy to read, nothing overlaps |

Also turn the phone the other way round, and force-quit then reopen (you stay signed in).

## Stop points

No external testers, no public link, no App Review. Guest play is off in this build, so it cannot be tested here.
