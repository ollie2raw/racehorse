# App icon brief and generation (iOS 1.0)

The one remaining artwork blocker: `AppIcon-512@2x.png` in the asset catalog is still the stock Capacitor placeholder
([apple-handoff.md §3](apple-handoff.md)). This file is the brief to hand to whoever draws it, and the proof that once a 1024 px master
exists, **one command produces every size and writes the asset catalog**. The generator already exists and is tested:
`client/scripts/generateBrandAssets.mjs` (details and flags: [brand-assets.md](brand-assets.md)). No new script was needed; a second one
would be a second thing to keep in step with the catalog.

## 1. Brief for the designer

| | |
|---|---|
| Product | Racehorse Dominoes: a premium daily dominoes strategy game, closer to a chess app than to a casino or a kids' game |
| Feeling | serious, quiet, competitive; dark and atmospheric; confident, not loud |
| Mark | the existing **R monogram** already used in the app's top-left brand button (an ivory-and-brass angled "R"). Keep it recognisable; refine, do not reinvent |
| Background | solid brand navy **#0A0E17** (the launch screen and `capacitor.config.ts` `backgroundColor`) or a close, approved dark. **Matte, no gradient** (house rule: no gradient fills) |
| Palette | ivory (warm white), restrained brass/gold; at most one cool accent (the cyan/blue used for navigation) |
| Optional device | a single ivory domino tile edge or pip pair, only if it stays legible at 29 px. The R alone is acceptable |
| Never | text other than the R; a horse; a casino, poker-chip, gold-coin or wood-grain look; a drop shadow or bevel baked into the art; a border or rounded corners; the Apple logo or other brands; a number or badge |
| Reference | `docs/polish-audit/after/b2-puzzle-rush-667x375.jpg` shows the logo and palette in the product |

## 2. File requirements (what the generator enforces)

| Requirement | Why |
|---|---|
| **1024 x 1024 px PNG**, square | App Store icon size; every other size is scaled from it |
| **No alpha channel at all** (not even fully opaque) | App Store Connect rejects an icon with alpha (ITMS-90717). The script refuses alpha and `tRNS` |
| **Square corners, full bleed** | iOS draws the rounded mask itself; pre-rounded art shows a dark halo |
| 8 bits per channel, **sRGB** tagged | untagged files are accepted with a warning and treated as sRGB; export tagged |
| Key detail inside the central ~80% | the same file feeds the web "maskable" icons, which are cropped |
| Legible at 16 x 16 | the favicons come from it |
| Keep the vector source (SVG / Figma) | the PNG is an export; you will need it again |

Optional, for iOS 18+: dark and tinted appearances. The catalog written today holds one universal 1024 entry; Xcode derives all sizes
and appearances from it. Dark/tinted variants are not required for submission and are out of scope for 1.0.

## 3. Generate every size from the one master

From the repo root, with the real master at `<icon-1024.png>`:

```sh
# 1. Validate, list the outputs, write nothing:
node client/scripts/generateBrandAssets.mjs --icon <icon-1024.png> --dry-run
# 2. Stage into a scratch folder and look at every file (icon at 16 px especially):
node client/scripts/generateBrandAssets.mjs --icon <icon-1024.png> --client-dir <any scratch folder>
# 3. Write into the project (asset catalog + web icons + favicons):
node client/scripts/generateBrandAssets.mjs --icon <icon-1024.png>
```

Then `npm run build:ios --prefix client`, open `client/ios/App/App.xcodeproj`, confirm the asset catalog shows no warning, run on a
device, and commit the generated files with the favicon `<link>` change from brand-assets.md step 2. `client/scripts/iosProjectSettings.test.ts`
fails if the committed icon is not 1024 x 1024, has alpha, or the catalog is not one universal slot, so CI backs size and alpha (not sRGB tagging; check that by eye or with `sips -g profile`). The generator also takes `--social <dir>` for 1024 and 400 px avatars.

### What the generator writes (proven 2026-12-20)

Run against a synthetic opaque 1024 px fixture (a flat #0A0E17 square, **not** artwork), staged to a scratch folder with `--client-dir`.
Every file was then measured with `sips`:

| Output (under `client/`) | Pixels | Alpha |
|---|---|---|
| `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` | 1024 x 1024 | no |
| `ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json` | one entry: `universal`, `ios`, `1024x1024` | n/a |
| `public/apple-touch-icon.png` | 180 x 180 | no |
| `public/icon-192.png`, `public/icon-512.png` | 192, 512 | no |
| `public/favicon-32.png`, `public/favicon-16.png` | 32, 16 | no |
| `public/favicon.ico` | 16 + 32 + 48 | n/a |

The dry run warned only that the fixture had no colour profile tag, as intended. The splash images are untouched unless `--mark` is
given, and the launch screen is a plain navy view with no image, so no splash artwork is needed for 1.0.

## 4. Acceptance (a person must do these; none can be done without the artwork)

- [ ] 1024 px master passes `--dry-run` with no error.
- [ ] Looked at in Finder Quick Look at 1024, 180, 60 and 16 px; the R reads at 60 px.
- [ ] On a device: home-screen icon is the new art, the label reads `Racehorse`, no white halo at the corners.
- [ ] App Store Connect accepts the build (Validate App in Organizer reports no icon error).
- [ ] The same 1024 PNG is the one uploaded as the App Store marketing icon (App Store Connect takes it from the build).
