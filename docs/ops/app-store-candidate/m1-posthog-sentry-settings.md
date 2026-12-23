# M1: the exact PostHog and Sentry settings to check

For the open question in [app-privacy-answers.md](app-privacy-answers.md) M1: the manifest on `main` declares **Coarse Location** (held draft PR #764 drops it once you confirm), the live privacy policy says "PostHog is
set to discard IP addresses, so analytics does not work out your location". Written 2026-12-20. **Nothing here has been checked**: it needs your
PostHog and Sentry logins, which this repository and I do not have. **On `main` the Coarse Location entry, the App Store answers and the pinned test
(`client/scripts/privacyManifest.test.ts`) change only when held draft PR #764 merges, after you confirm.** Dashboard screens change, so where a label may have moved it says so; the
verification steps (section 4) do not depend on the labels.

## 1. What the code already does (verified in the repo)

| Fact | Where |
|---|---|
| The client sends events to `https://us.i.posthog.com` (or `VITE_POSTHOG_HOST`) with `person_profiles: 'always'`, `autocapture: false`; it sets **no** IP option, so whether an IP is kept is decided by the PostHog project, not the app | `client/src/lib/analytics.ts` |
| Sentry client: `sendDefaultPii` is not set and `setUser` is never called; production only; URLs with auth fragments are redacted | `client/src/main.tsx`, `client/src/lib/redactAuthUrl.ts` |
| Sentry server: `sendDefaultPii` is not set and no `setUser` call exists in `server/src`; passwords, tokens and email fields are scrubbed | `server/src/index.ts`, `sentryScrubbers.ts` |
| The policy sentence is built from `VITE_LEGAL_POSTHOG_LOCATION` in the build environment; any value other than `discarded` makes the policy say PostHog may derive an approximate location | `client/src/legal/legalConfig.mjs` `posthogDerivesLocation` |

## 2. PostHog: what to check and set

Project: the one whose public key is `VITE_POSTHOG_KEY` in the iOS build (US cloud).

1. **Project settings > General > "IP data capture configuration" > "Discard client IP data": turn it ON.** (This is the setting named in
   `posthog-location-decision.md`. If the label has moved, search the project settings for "IP".) With it on, PostHog stores no `$ip` and does not derive
   GeoIP from the request.
2. **Check the GeoIP step is not adding location anyway.** PostHog's GeoIP enrichment is a pipeline step (shown under Data pipelines > Transformations,
   "GeoIP", or under project settings in older projects). Note whether it is enabled. With step 1 on it has no IP to work from, but if you can switch it off,
   do, so the answer does not depend on one toggle.
3. Write down the **date and time** you changed it. Events before that moment still hold `$ip` and `$geoip_*`; the policy sentence is true from then on, not
   backwards.

## 3. Sentry: what to check and set

Two Sentry projects may exist (client and server; the build's `VITE_SENTRY_DSN` and the server's DSN). Do this for **each**.

1. **Project Settings > Security & Privacy > "Prevent Storing of IP Addresses": turn it ON.** (Organisation Settings > Security & Privacy has the same switch for
   every project; either satisfies this. Label has moved between versions: search "IP".)
2. Same page: **"Use Default Scrubbers" ON** and **"Scrub IP Addresses" ON** (the second name appears in some versions).
3. Optionally add an advanced data-scrubbing rule: Remove > IP addresses > from `**`, to cover any event path that carries one.
4. Note the date and time you changed it.

Why it matters even though the SDKs do not set the user: the browser SDK's events are ingested with the connection's IP unless the project refuses to store it
(Sentry's default is to infer it). This is the least certain part from outside, so confirm it by looking at an event (section 4).

## 4. Prove it (do this after changing the settings, with a real event)

**PostHog**
1. In the iOS build (or the website) open the app and play to a `game_opened` event.
2. PostHog > Activity (live events) > open the new event > Properties. **Pass:** no `$ip`, and no property starting `$geoip_`.
3. Also open the person (it is linked to the account id after sign-in) > Properties. **Pass:** no `$geoip_*` person properties set after your change.
4. Or run in SQL / HogQL insights, for the time after the change:
   `SELECT count() AS events, countIf(isNotNull(properties.$geoip_country_code)) AS with_country, countIf(isNotNull(properties.$ip)) AS with_ip FROM events WHERE timestamp > toDateTime('<change time>')`
   **Pass:** `with_country = 0` and `with_ip = 0`.

**Sentry**
1. Cause one error in production (for example a deliberately malformed request from a test account) or wait for a real one, **after** the change.
2. Open the issue > latest event > the **User** panel. **Pass:** no IP address shown, and the raw event JSON has no `user.ip_address`.
3. Repeat for the server project.

## 5. Record it, then tell me

| | Setting | Value | Checked by / date |
|---|---|---|---|
| PostHog client IP discard | Project settings | | |
| PostHog GeoIP step | Data pipelines | | |
| Sentry client: prevent storing IPs | Project | | |
| Sentry server: prevent storing IPs | Project | | |
| PostHog event after change shows no `$ip` / `$geoip_*` | Live events | | |
| Sentry event after change shows no IP | Issue event | | |

## 6. What each answer means (the change is prepared as held draft PR #764; merge it only after you confirm)

- **All six confirmed:** drop Coarse Location in one change: remove its entry from `PrivacyInfo.xcprivacy`, from this test's list in
  `privacyManifest.test.ts`, from [app-privacy-answers.md](app-privacy-answers.md) and the owner checklist, and re-archive. The policy already says "discarded", and
  the build's `VITE_LEGAL_POSTHOG_LOCATION` must read `discarded` (confirm it in the `.env.ios` you archive from).
- **Anything not confirmed or not possible:** keep Coarse Location, and in the same change set `VITE_LEGAL_POSTHOG_LOCATION=derived` in the archive environment so
  the policy says PostHog may derive an approximate location from the IP address. Never submit with the policy and the manifest disagreeing.
- Operational logs (Render, Vercel, Supabase keep request IPs) are disclosed separately in the policy ("Logs") and do not change this decision.

## 7. Not verified

All dashboard labels (they move between PostHog and Sentry releases); the current state of every setting; whether Sentry infers IPs for the browser SDK in your
project's configuration (so section 4 is the test, not the label).
