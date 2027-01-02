# Women avatar expansion v1

Six picker-eligible character icons in the Racehorse navy, brass, ivory, and electric-blue style. This PR contains image assets and manifests only. It does not implement picker, profile, or match rendering.

## Characters

- `domino-queen`: silver-white hair and a double-one domino circlet gem.
- `knight-captain`: ivory helm, blue plume, determined expression. This is the earlier approved middle Knight concept.
- `strategist`: dark hair with a wide silver streak, bold glasses, and a double-two domino brooch.
- `champion`: short curls, blue racing sash, horse-emblem medal.
- `jockey`: navy, gold, and blue racing cap and silks with a braid.
- `dealer`: auburn bob and one double-one domino tile.

## Files

- `png/1024/*.png`: 1024px transparent masters, transparent outside the circle.
- `webp/256/*.webp` and `webp/128/*.webp`: optimized UI variants.
- `manifest.json`: six picker-eligible entries with paths, dimensions, and byte sizes. The parent `../manifest.json` adds these six entries after the existing 15 without changing those entries.
- `contact-sheet.png`: existing King, Knight, Fox, and reserved Fritz plus all six concepts at actual 96px, 48px, and 24px sizes.

## Domino pip verification

- Queen circlet gem: double-one, one centered pip per half (2 total).
- Strategist brooch: double-two, two diagonal pips per half (4 total).
- Dealer tile: double-one, one centered pip per half (2 total).
- Captain, Champion, and Jockey show no dominoes or pips.

Oliver approved the direction. Final contact sheet visual approval is required before Claude wires these into the picker/Profile.
