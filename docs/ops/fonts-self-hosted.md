# Self-hosted fonts (Barlow Condensed and Outfit)

Since this change nothing is requested from Google for fonts: not by the iOS app, not by the website. Before it, `client/index.html` loaded both families from
`fonts.googleapis.com` / `fonts.gstatic.com` through a render-blocking stylesheet, Google received every visitor's IP address, and the privacy policy had to say so.

## What ships

| | |
|---|---|
| Files | `client/public/fonts/*.woff2` (14 files, 192 KB) and the two licence texts; served at `/fonts/...` (on iOS from the app bundle, so no network) |
| Faces | Barlow Condensed 600, 700, 800, 900 (static) in the `latin`, `latin-ext` and `vietnamese` subsets; Outfit 400 to 900 as one variable file per subset (`latin`, `latin-ext`) |
| CSS | `client/src/styles/fonts.css`, imported first in `client/src/main.tsx`. `font-display: swap`, and the **same `unicode-range` per subset** Google served, so the browser still fetches only the subsets a page uses |
| Preload | `index.html` preloads `outfit-variable-latin` and `barlow-condensed-700-latin` (the faces nearly every screen uses) |
| Removed | the Google `<link>`s in `index.html`; `fonts.googleapis.com` from `style-src` and `fonts.gstatic.com` from `font-src` in `vercel.json` and `client/public/_headers`; the "Google Fonts" provider line in the privacy policy (`client/src/legal/legalContent.mjs`) |
| Caching | `vercel.json`: `/fonts/*` gets `max-age=604800, stale-while-revalidate=86400` (the file names are not content-hashed) |

## Licences (checked 2026-12-20)

| Family | Licence | Copyright notice | Text shipped |
|---|---|---|---|
| Barlow Condensed | SIL Open Font License 1.1 | Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow) | `/fonts/OFL-Barlow-Condensed.txt` |
| Outfit | SIL Open Font License 1.1 | Copyright 2021 The Outfit Project Authors (https://github.com/Outfitio/Outfit-Fonts) | `/fonts/OFL-Outfit.txt` |

The OFL permits using, bundling, embedding and redistributing the fonts with software, **provided the copyright notice and licence text accompany them**
(they sit next to the files and are part of the iOS bundle and the website), and forbids selling the fonts on their own. The files are unmodified copies of
what Google Fonts served, and the licence texts are the ones in the upstream `google/fonts` repository (`ofl/barlowcondensed/OFL.txt`, `ofl/outfit/OFL.txt`).
**Verified 2026-12-20 by re-download:** all 14 WOFF2 files are byte-identical (SHA-256) to what `fonts.googleapis.com` serves for the stylesheet in section "How the files were produced" today, and both licence texts are byte-identical to upstream.
This is the repository's reading of the licence, not legal advice; the owner may want an App Store attribution line if their policy wants one.

## How the files were produced (to re-do it or add a weight)

1. Fetch the exact stylesheet the app used, with a Safari user agent so Google returns WOFF2:
   `https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800;900&family=Outfit:wght@400;600;700;800;900&display=swap`
2. Download each `src: url(...)` WOFF2 into `client/public/fonts` as `<family>-<weight or variable>-<subset>.woff2`.
3. Copy each `unicode-range` into the matching `@font-face` in `fonts.css` (Outfit's five weights are one file, so one `font-weight: 400 900` face per subset).
Adding a weight or family means repeating this and updating `client/scripts/selfHostedFonts.test.ts` (it pins that every face points at a shipped file).
`client/scripts/generate-og-images.mjs` still loads Google Fonts: it is a build-time tool that renders share images on a developer machine, ships nothing, and
touches no player.

## What proves it

- `client/scripts/selfHostedFonts.test.ts`: no Google host in `index.html`, `vercel.json` or `_headers`; every `@font-face` URL is a shipped file; licences present;
  the policy source no longer mentions Google.
- `client/e2e/self-hosted-fonts.spec.ts`: loads Home, asserts zero requests to a Google font host, font files fetched from `/fonts`, and Outfit and Barlow Condensed
  faces actually loaded. It fails on the previous build (6 Google requests) and passes now.
- Look: the same eight screens at 667x375, 844x390 and 932x430 captured before and after and compared pixel by pixel: **17 of 24 are identical (0 pixels differ by
  more than 24 levels); the rest differ in 0.04 to 0.07% of pixels**, all inside a live countdown (28x10 px) or an animated stats strip (129x28 px) that looks
  identical when cropped. Images: `docs/polish-audit/fonts/`.

## Owner steps

- **Bump the privacy policy's effective date** (`VITE_LEGAL_POLICY_EFFECTIVE_DATE`) when this ships: the policy text changed (the Google Fonts line is gone).
- On a device, in airplane mode, confirm headings are still Barlow Condensed ([device-matrix.md](app-store-candidate/device-matrix.md) item 3).
- Nothing changes in App Store Connect: Google Fonts was never part of the App Privacy answers (it was flagged as M3 in `app-privacy-answers.md`).
