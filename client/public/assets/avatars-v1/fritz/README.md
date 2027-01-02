# Fritz reserved bot icon

**Reserved for Fritz/the bot. Bot-only. Never include this icon in the player picker and never allow a player profile to select or store `fritz`.** This handoff contains art only; Claude Code owns any reserved rendering and picker-exclusion implementation.

## Files

- `png/1024/fritz.png`: transparent 1024px master, with alpha outside the circular medallion.
- `webp/256/fritz.webp` and `webp/128/fritz.webp`: optimized UI variants.
- `manifest.json`: stable id `fritz`, marked `reserved`, `botOnly`, and `pickerEligible: false`, plus exact file paths/dimensions/bytes.
- `contact-sheet.png`: Fritz beside four existing player icons at actual 96px, 48px, and 24px sizes on navy.

## Character references used

The character identity follows the existing friendly ivory/silver robot with a dark faceplate, cyan arc eyes, and brass trim from these repository images:

- `client/src/assets/home/daily-fritz-art.webp`
- `client/src/assets/home/newHOMEdailyfritz.webp`
- `client/src/assets/bot/playfritz2png.webp`
- `client/public/fritz2.webp`

The player pack’s navy field, gold ring, crop, and rendering style were checked against `white-horse`, `black-horse`, `fox`, and `domino-knight` in `client/public/assets/avatars-v1/webp/256/`. Fritz has no dominoes in this art, so there are no pips to interpret.

No player-facing picker, Settings, profile, match, API, or database code is included.
