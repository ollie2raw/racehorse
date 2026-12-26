# iOS legal values pack and age-rating answers

Written 2026-12-23. Docs only, Tier A. Nothing was entered anywhere and no build was run. Public values below were read from the
live site on 2026-12-23 (read-only GETs of `https://playracehorse.com`, `/privacy`, `/terms`, `/support`). No private value is in this
file. Companion docs: [ios-values-guide.md](ios-values-guide.md), [legal-release-configuration.md](legal-release-configuration.md),
[testflight-first-build.md](testflight-first-build.md), [app-store-candidate/store-listing-final.md](app-store-candidate/store-listing-final.md).

## 1. The variables and what the release guard enforces

Source: `client/src/legal/legalConfig.mjs` (the only place the five facts live) and `client/scripts/legalReleaseGuard.mjs`
(`validateReleaseLegalConfig`). `npm run build:ios` runs the guard first. There are exactly five variables; the first has `LEGAL_` twice
on purpose (prefix `VITE_LEGAL_` plus key `LEGAL_ENTITY_NAME`).

| Variable | Allowed values | The guard rejects |
|---|---|---|
| `VITE_LEGAL_LEGAL_ENTITY_NAME` | any non-empty text | missing, blank, contains `OWNER_PLACEHOLDER_`, `to be confirmed`, or any `[...]` square brackets |
| `VITE_LEGAL_SUPPORT_EMAIL` | `name@domain.tld` | the same unresolved tests, or anything not matching `^\S+@\S+\.\S+$` |
| `VITE_LEGAL_MINIMUM_AGE` | whole number 1 to 120, digits only | unresolved, non-digits (`13+`), 0, above 120 |
| `VITE_LEGAL_POLICY_EFFECTIVE_DATE` | anything `Date.parse` reads (use `2026-10-14`) | unresolved, or an unparseable date |
| `VITE_LEGAL_POSTHOG_LOCATION` | exactly `derived` or `discarded` | unresolved, any other word |

There is no bypass. A separate guard check also fails the build if `VITE_RUM_SAMPLE_RATE` is set to anything other than `0` or the
rate the privacy text states; leave it unset. Related but not legal: keep `VITE_ENABLE_GUEST_PLAY=false` (the policy only describes guest
accounts when it is `true`).

## 2. Paste-ready block for the git-ignored `client/.env.ios`

Add these five lines to the file you create from `client/.env.ios.example`. Do not paste the comments if you prefer; they are plain
`#` lines and safe.

```sh
# Source: https://playracehorse.com/privacy and /terms, "operated by Oliver Morid" / "Oliver Morid, the operator of Racehorse Dominoes".
VITE_LEGAL_LEGAL_ENTITY_NAME=Oliver Javad Morid
# Source: /privacy, /terms and /support all show "support@playracehorse.com".
VITE_LEGAL_SUPPORT_EMAIL=support@playracehorse.com
# Source: /privacy and /terms: "You must be 13 or older to create an account."
VITE_LEGAL_MINIMUM_AGE=13
# Source: /privacy and /terms header: "Effective 2026-10-14".
VITE_LEGAL_POLICY_EFFECTIVE_DATE=2026-10-14
# Source: /privacy: "PostHog is set to discard IP addresses, so analytics does not work out your location."
VITE_LEGAL_POSTHOG_LOCATION=discarded
```

| Variable | Value | Status | Note |
|---|---|---|---|
| `VITE_LEGAL_LEGAL_ENTITY_NAME` | `Oliver Javad Morid` | CONFIRMED by the owner 2026-12-24 (Apple legal name); the live site still shows `Oliver Morid` until the Vercel value is updated (OWNER_ACTIONS row 19) | The seller name on the Apple account. It should match the seller name on the Apple account (individual enrolment shows the personal name; an organisation shows the entity). Note `/support` names no operator |
| `VITE_LEGAL_SUPPORT_EMAIL` | `support@playracehorse.com` | ready as a value; needs-owner that it receives mail | Shown on all three pages. App Review checks it works: [support-and-smtp-runbook.md](app-store-candidate/support-and-smtp-runbook.md) |
| `VITE_LEGAL_MINIMUM_AGE` | `13` | ready | Same on `/privacy` and `/terms`; matches the store-listing and age-rating docs |
| `VITE_LEGAL_POLICY_EFFECTIVE_DATE` | `2026-10-14` | ready | Keep equal to the website so app and web say the same. If the policy text changes before release (for example guest play on), the date must be updated on web and iOS together |
| `VITE_LEGAL_POSTHOG_LOCATION` | `discarded` | ready (owner-reported 2026-12-23) | The owner confirmed on 2026-12-23 that PostHog IP discard is on, GeoIP is paused and Sentry IP prevention is on; Coarse Location was dropped in #764. Re-check before each release. This is what the live policy says today. It is true only while the owner has finished turning on PostHog's IP discard / GeoIP handling and has verified a fresh event carries no `$geoip_*` properties ([m1-posthog-sentry-settings.md](app-store-candidate/m1-posthog-sentry-settings.md)). Do not build with `discarded` before that: the guard cannot tell. If the setting cannot be confirmed, the truthful value is `derived` and the web policy must change with it ([posthog-location-decision.md](app-store-candidate/posthog-location-decision.md)) |

To check the file without a build, run the guard from the `client` folder with the env file present: `node scripts/legalReleaseGuard.mjs ios`. Not run here.

## 3. Age-rating answers for App Store Connect

Evidence: `docs/ops/app-store-readiness.md` section 3 and `docs/ops/app-store-candidate/store-listing-final.md` section 4. Expected
result 4+. Apple changes this questionnaire wording yearly and this author did not see Apple's current form: every row is
**confirm at submission** in the sense that the question text, and any new question, must be read on screen. Rows marked
"wording risk" are the ones a re-wording could flip.

| Question (topic) | Answer | One-line reason from the code and copy | Confirm at submission |
|---|---|---|---|
| Cartoon or fantasy violence; realistic violence; graphic violence | None | A dominoes game, no such assets | wording risk low |
| Horror or fear themes | None | None in code or copy | no |
| Sexual content or nudity; profanity or crude humour | None | No such content; no free text between players | no |
| Alcohol, tobacco or drug references or use | None | None in code or copy | no |
| Medical or treatment information | None | None | no |
| Simulated gambling | None | No wagering, stakes, currency, loot boxes or prizes; ratings and streaks are points only | wording risk: Apple may ask about "contests" separately |
| Real-money gambling; contests | None | No money, no purchases, tournaments are off in this build and prize-free | wording risk |
| Loot boxes | None | No purchases or random paid rewards | no |
| Unrestricted web access | No | No in-app browser; Privacy, Terms and Support are in-app pages ([native-surface-audit.md](app-store-candidate/native-surface-audit.md)) | no |
| Messaging or chat between users | No | Players send preset emotes only: `client/src/match/liveMatchScreenTypes.ts:98` (`onSendRoomEmote(emote: RoomReactionEmote)`); no free text | wording risk: newer forms ask about "communication" generally |
| User-generated content | **Usernames only, with report, block and filter (owner ruling 2026-12-26; supersedes the flat No)** | The only player-authored text another player sees is a username. Report and block exist: client `client/src/moderation/PlayerSafetyActions.tsx`, `client/src/moderation/moderationApi.ts`, `client/src/moderation/reportableOpponent.ts`; server `server/src/moderation/routes.ts`, `server/src/moderation/blockStore.ts`; the live `/terms` and `/support` describe both | Confirm Apple's wording at submission and answer to match the ruling; write down what the screen said |
| Parental controls; age assurance | None | Account policy is 13+ via `VITE_LEGAL_MINIMUM_AGE` (`legalConfig.mjs`); no Kids-category claim | confirm 13 matches the rating screen |
| Made for Kids | Do not tick | Account minimum is 13 and the app is not a Kids-category app | no |
| Health, wellness, mature or suggestive themes (if offered) | None | None in code or copy | new questions possible |
| Any question Apple has added since this was written | not known | | yes |

Expected rating 4+. A 4+ rating with a 13+ account policy is allowed. Not verified: Apple's current questionnaire.

## 4. True unknowns

- RESOLVED 2026-12-23 (owner-reported): PostHog IP discard on, GeoIP paused, Sentry IP prevention on, so `discarded` is correct and Coarse Location is not declared (#764). The repo cannot read PostHog settings: re-check before each release.
- RESOLVED 2026-12-24 (owner-confirmed): the support mailbox receives mail. Not testable from the repo.
- UNKNOWN: Apple's current age-rating questionnaire wording.

## 5. Owner decisions (three)

1. RESOLVED 2026-12-24: the Apple seller name is `Oliver Javad Morid`; the support mailbox `support@playracehorse.com` is confirmed. (Original question: is `Oliver Morid` the name the Apple seller account will show?) If the account is an organisation, use its exact registered name in
   `VITE_LEGAL_LEGAL_ENTITY_NAME` and update the website value to match.
2. RESOLVED 2026-12-26 (owner ruling): User-Generated Content is described as usernames only, with report, block and filter (not a flat No); confirm Apple's wording at submission.
3. RESOLVED 2026-12-23 (owner-reported): `discarded` is correct because the PostHog and Sentry settings were confirmed; use `derived` only if a setting is ever turned off.
