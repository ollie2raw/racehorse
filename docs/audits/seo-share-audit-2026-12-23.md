# SEO and share-link audit, 2026-12-23

Scope: every route reachable signed out on https://playracehorse.com, plus the build logic that produces its head tags
(`client/scripts/prerender*.mjs`, `client/index.html`, `vercel.json`, `client/scripts/generate-og-images.mjs`).
Tier B (client, prerender, meta and static assets only; no server, auth, rating or verifier change).

## How it was verified

- Live: read-only `curl` GETs of 35 paths on production (status, content type, head tags parsed), and of all 13 image URLs
  the pages reference (content type, then `file` for pixel size). Downloads went to a scratch folder and were deleted.
- Build logic: `client/scripts/prerenderHead.test.ts` runs the same head rewriting the build uses over `client/index.html`
  for every prerender route (about 300 assertions), plus the sitemap and robots generators and the `vercel.json` rewrites.
  It also runs against `client/dist` when `PRERENDER_DIST=1`; that was run once, after a real `vite build` and
  `node scripts/prerender.mjs`, and `dist` was deleted afterwards.
- Not done: no search-console data, no Lighthouse run, no real link-unfurl in Slack, iMessage, X or Facebook (those need
  the deployed change), no check of how Google treats the changes. See "Not verified".

## Route table (state on production before this PR)

All rows: `lang="en"`, `theme-color #04070c`, `og:type website`, `twitter:card summary_large_image`, status 200.
"Shell" = served from its own prerendered file; "home shell" = the SPA fallback, which carries the home page's title,
description and canonical. None had a robots meta, `og:image:width/height/alt`, `og:site_name` or structured data.

| Route | Shell | Title (before) | Canonical (before) | OG image | Verdict before |
|---|---|---|---|---|---|
| `/` | own | Racehorse Dominoes \| Daily Strategy Game | `/` | homeOG | ok |
| `/daily-fritz` | own | Daily Fritz \| Racehorse Dominoes | self | dailyfritznew | ok |
| `/daily-fritz/leaderboard` | own | Daily Fritz Leaderboard \| ... | self | dailyfritznew | ok |
| `/puzzle-rush` | home shell | home title | `/` | home card | gap: public hub with no shell, no own card |
| `/solo`, `/solo/fritz`, `/solo/ghost` | own | Single Player / Play vs Fritz / Ghost Mode | self | per-mode cards | ok |
| `/journey`, `/learn`, `/learn/how-to-play` | own | own | self | per-mode cards | ok |
| `/tournament`, `/multiplayer`, `/social` | own | own | self | per-mode / home | ok |
| `/privacy`, `/terms`, `/support` | own (full text) | own | self | home card | ok |
| `/multiplayer/private` | own | Private Match | self | multiplayer | gap: account-like, indexable, only a robots.txt Disallow |
| `/settings` | own | Settings | self | home | gap: same |
| `/players/:username` | one template shell | Player Profile | `/players` (not a real page) | home | gap: every profile canonicalised to a URL that serves the home shell; no noindex |
| `/tournament/:id`, `/tournament/:id/result`, `/tournament/history` | template shells | Tournament / Tournament Result | `/tournament/detail`, `/tournament/result` (not real URLs) | tournament | gap: wrong canonical; robots.txt Disallow named shell names, not real URLs, so it blocked nothing |
| `/stats`, `/friends`, `/games`, `/rating-history`, `/learn/recorder`, `/learn/guided-annotator`, `/admin/daily-fritz-health` | home shell | home title | `/` | home | gap: signed-in pages and internal tools share the home head, no noindex |
| `/practice` | home shell | home title | `/` | home | minor: public, thin; left as is (deferred) |
| `/about`, `/faq`, `/s/...`, `/invite/...` | do not exist | home | `/` | home | no such routes; there are no share-link URLs (the Daily Fritz share is text, see `docs/daily-fritz-share.md`), and private-room invites are codes, not URLs |
| any unknown path | home shell, status 200 | home | `/` | home | soft 404 (deferred, needs Vercel config) |

Other live findings: `/favicon.ico` returned the HTML home page (200 text/html); robots.txt and sitemap.xml are correct
types (`text/plain`, `application/xml`); all 13 images are real PNGs, the nine social cards 1200x630, `apple-touch-icon`
180x180, icons 192 and 512; the hidden crawl nav in `index.html` linked `/daily` for Puzzle Rush, which is not a route.

## Findings and what this PR does

Fixed (11):

1. **No noindex anywhere.** Added a `robots` meta (`noindex, follow`) to the shells that must not be listed: player
   profiles, settings, private rooms, tournament pages, and the new account shell. Decision on profiles: noindex, because
   one template file serves every username so no profile can carry its own title, description or card, and profiles
   are personal pages.
2. **Wrong canonical and og:url on template shells** (`/players`, `/tournament/detail`, `/tournament/result`: not real
   URLs). Noindex shells now name no canonical or og:url; indexable routes keep a self canonical.
3. **robots.txt Disallow list blocked nothing useful and hid the pages from the noindex tag.** It named shell names, not
   URLs, and a crawler blocked by robots.txt never reads a noindex meta. Now: `Allow: /` plus the sitemap line only.
4. **Puzzle Rush hub had no shell.** New prerendered `/puzzle-rush` (title, description with no figures, h1, own card
   `dailypuzzleHOMEBG.png`, in the sitemap) with a `vercel.json` rewrite. The card's alt text is the ruled headline:
   "Puzzle Rush. 15 puzzles. Two minutes. Beat the clock." The stale test that required that card to be unused now requires
   it to be used only by `/puzzle-rush`.
5. **Signed-in pages and internal tools inherited the home head.** One noindex `account.html` shell, with rewrites for
   `/stats`, `/friends`, `/games`, `/rating-history`, `/learn/recorder`, `/learn/guided-annotator`,
   `/admin/daily-fritz-health`. The app still sets its own tab title at runtime.
6. **Social cards lacked size, type and alt text.** Added `og:image:type/width/height/alt` and `twitter:image:alt` to
   every route, with alt text taken from the words printed on each card.
7. **No `og:site_name` or `og:locale`.** Added.
8. **Dead link in the hidden crawl nav:** `/daily` changed to `/puzzle-rush`.
9. **`/favicon.ico` served HTML.** The brand generator's favicon set (`favicon.ico`, `favicon-32.png`,
   `favicon-16.png`) now exists in `public/` and `index.html` links it.
10. **Web icons were out of step with the iOS icon (#769).** `apple-touch-icon.png`, `icon-192.png` and `icon-512.png`
    regenerated with `generateBrandAssets.mjs` from the committed iOS icon master (same art, now opaque RGB, mark
    centred with padding). One generator test used the old `icon-512.png` as a "bad master" fixture and now uses
    `brand_logo.png`.
11. **No test pinned any of this.** `prerenderHead.test.ts` (new) pins, per route: unique title and description with
    length bounds, canonical and og:url, the full OG and Twitter set, image alt, noindex routes, sitemap equals the
    indexable list, robots.txt has no Disallow, rewrites exist for the new shells, crawl-nav links resolve, and Daily
    Fritz routes make no strength claim (same denylist idea as `dailyFritzCopy.noStrengthClaims.test.tsx`, which stays
    green). To keep the head logic testable it moved from `prerender.mjs` into `prerenderHead.mjs`; behaviour for existing
    routes is unchanged apart from the additions above.

No visible page copy changed; only meta, the hidden shell text for new routes, static files and the Vercel rewrite list.

## Deferred, not built

- **Soft 404s (needs Vercel config, owner/Tier C).** Every unknown path returns 200 with the home shell. Suggested:
  replace the `/(.*)` catch-all rewrite with an explicit allowlist of the SPA's dynamic prefixes plus a final rule that
  serves a `404.html` with status 404 (for example, in `vercel.json`, `routes` entries with `"status": 404` and
  `"dest": "/404.html"`), then verify on a preview deployment that deep links to `/players/x` and `/tournament/x` still
  work. Not changed here: it alters routing for every URL and is not client-only meta.
- **Per-profile and per-tournament titles and cards** need server-side rendering or an edge function; out of scope.
- **`/practice`** is public but still uses the home shell; give it a shell once its copy is settled.
- **Structured data (JSON-LD)** none added. A `WebSite` entry would be accurate but has no rich-result benefit without
  ratings or offers, and none may be invented.
- **Manifest** marks the same artwork as both `any` and `maskable`; a real maskable icon needs a safe-zone variant.
  `twitter:site` is omitted because no handle is on record.
- **Sitemap** has no `lastmod`; search engines largely ignore `changefreq` and `priority`.

## Owner decisions

1. Approve noindex for player profiles (this PR), or ask for indexable profiles, which needs per-profile rendering.
2. Soft-404 handling in `vercel.json` (suggestion above), as its own Tier C change.
3. Whether the home card or the Puzzle Rush card should lead for `/puzzle-rush` if Puzzle Rush figures change
   (`docs/OWNER_ACTIONS.md` item 14 still applies).

## Not verified

Live behaviour after deploy (the head changes were verified on built output, not on production); link unfurls in real
apps; the visual quality of the regenerated icons beyond viewing the 512 px file; Google's handling of noindex on
`/players/:username` over time.
