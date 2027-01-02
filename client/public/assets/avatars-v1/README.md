# Racehorse character avatars v1

Asset-only handoff for Claude Code. This pack contains the 15 owner-selected concepts; the split-tile duo is intentionally absent. No app code or profile upload flow is included.

## Files

- `png/1024/<id>.png`: transparent master PNG; transparent outside the circular medallion.
- `webp/512`, `webp/256`, `webp/128`: optimized UI delivery sizes. Choose the closest suitable size for the rendered CSS diameter and device pixel ratio.
- `manifest.json`: stable IDs, display names, paths, dimensions, and byte sizes for every icon file.
- `source/avatars-v1-source-sheet.png`: approved 15-concept sheet used for the exports.
- `contact-sheet.png`: all 15 icons shown at actual 96 px, 48 px, and 24 px sizes on a dark navy background.

## Stable IDs

`white-horse`, `black-horse`, `grey-horse`, `chestnut-horse`, `fox`, `rabbit`, `owl`, `raven`, `bull`, `wolf`, `domino-knight`, `domino-king`, `horse-emblem`, `fox-emblem`, `horse-face-emblem`.

The circular ring and dark navy field are part of each icon. Keep `object-fit: contain`; do not add another crop ring or stretch the image. The domino knight, domino king, and fox emblem use the normal tile pip patterns: knight 5 and 6, king 4, fox emblem 4.

The character artwork is intended to read at 24 px; fine pip detail is not a gameplay surface and is not expected to be individually countable at that size.
