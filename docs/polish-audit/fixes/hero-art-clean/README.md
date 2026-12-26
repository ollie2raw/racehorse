# hero-art-clean

Owner ruling 2026-12-26: the Daily Fritz and Puzzle Rush hero cards on Home show their art edge to edge and clean. No fade, blur, vignette or glow band across the middle of the card, and none baked into the art edges.

## Files

BEFORE and AFTER crops of each card (JPEG, quality 70, Chromium, signed out): `before-*` and `after-*`, at 1280x800, 390x844 and the installed-app shell at 844x390 (`-native`).

## What was removed

- `RacehorseHomeArt.css`: the `mask-image` / `-webkit-mask-image` gradients on `.home-card-art--fritz`, `.home-card-art--puzzle` and the phone `.today-home .home-card-art`; the `::after` gradient veils on both art boxes; the wide and phone `.home-card-scrim` gradients and their inset box-shadows.
- `native-landscape.css`: the now redundant `mask-image: none` on the native Puzzle crop (comment updated).
- `HomeScreen.tsx`: the two `.home-card-scrim` divs inside the Daily Fritz and Puzzle Rush cards. Other screens keep their own scrim.
- `homefinalpuzzle-crop.webp`: the baked soft alpha edges.

## Regenerating `homefinalpuzzle-crop.webp`

The old crop was the full scene (`homefinalpuzzle.png`, 1774x887) cut at x 883..1723 with alpha edges. The new one is an opaque cut of the same scene, 840x887, starting at x 916 so that no sliver of the neighbouring tile is left on the left edge:

```
sips -c 887 840 --cropOffset 0 916 client/src/assets/home/homefinalpuzzle.png --out /tmp/crop.png
cwebp -q 75 -m 6 /tmp/crop.png -o client/src/assets/home/homefinalpuzzle-crop.webp
```

Size 14,298 B before, 12,888 B after. The Daily Fritz art (`newHOMEdailyfritz.webp`) and the phone variants (`mobile/*-1x.webp`, `*-2x.webp`) were checked and are already fully opaque (alpha 255 on all four edges), so they are unchanged.
