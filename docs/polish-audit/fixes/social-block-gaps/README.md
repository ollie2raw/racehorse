# social-block-gaps: before and after (PR #894)

Phone portrait 390x844, Chromium, dev server with stubbed backends (fake player "maya", viewer blocks her).
"before" is origin/main source for the two touched files; "after" is this branch.

- `profile-block-before.jpg`: /players/maya right after Block is confirmed. The button flips to Unblock, but no message is shown.
- `profile-block-after.jpg`: same step. The standard toast "maya is blocked." appears at the top (cropped to the top 420 px).
- `highlights-before.jpg`: Social page, Recent Highlights, with a blocked author who has the top score. The card names the blocked author (Most Wins, Top Score).
- `highlights-after.jpg`: same data. The blocked author no longer appears in the card (dashes).

Both after images were taken on the branch head before the review-fix commit's bridge gate was exercised differently; the gate only changes the sign-in, loading and error cases, not this happy path.
