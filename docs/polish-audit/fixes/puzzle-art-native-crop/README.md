# Native Puzzle Rush art no longer sits behind the Play button (short landscape)

Before: the installed-app short-landscape Puzzle card used the full scene at `cover`, which put the vertical stack and a tile behind the end of
the Play button. After: the tighter crop (`homefinalpuzzle-crop.webp`, faded edges) fitted to the width of a narrower art box (44%) that starts after
the button. Cards are element screenshots (Chromium, installed-app shell stub, signed out).

- before-844x390.jpg / after-844x390.jpg
- before-667x375.jpg / after-667x375.jpg
- after-956x440.jpg
- after-390x844.jpg (native portrait: this PR does not change it, shown for reference)

Native portrait at 440x956 and 402x874 was also looked at before and after and is unchanged (compact-shell rules untouched).
