# iOS build values: where to find or decide each one (owner guide, 2026-12-21)

`npm run build:ios` (in `client/`) refuses to build until real public values are present. I ran it on 2026-12-21 in a scratch copy of the repo: it stopped at the very first
guard (the legal values) and I did not work around it. This is the full list of what it needs, in the order it checks, with plain steps. **Nothing here is secret
except where marked: everything in `.env.ios` ends up inside the app and can be read by anyone who unpacks it.** Never put a service-role key, `ADMIN_SECRET` or any password in it.

Two files, both git-ignored (never commit them):
- **`client/.env.ios`**: created with `cp client/.env.ios.example client/.env.ios`. Holds everything below.
- The five legal values go in the same file, with the prefix `VITE_LEGAL_` (for example `VITE_LEGAL_SUPPORT_EMAIL=help@yourdomain.com`).

Legend: **DECIDE** = a choice only you can make (I do not guess these; the pages print "[... to be confirmed]" until you do). **FIND** = a value you copy from a dashboard. **FIXED** = already decided, just type it.

## A. The five legal values (checked first; the build stops here today)
| Variable in `.env.ios` | Kind | What it is | Steps |
|---|---|---|---|
| `VITE_LEGAL_LEGAL_ENTITY_NAME` | **DECIDE** | The person or company that operates Racehorse Dominoes, printed in the Privacy Policy and Terms wherever the text says "we". | Use the legal name you enrol with in the Apple Developer Program (individual: your full legal name; company: the registered company name exactly). It should match the "seller" name Apple will show on the App Store page. If unsure, decide this together with the Apple enrolment (owner checklist item 1). |
| `VITE_LEGAL_SUPPORT_EMAIL` | **DECIDE** + a task | Where players write for support and privacy requests. Also shown as a link. | Pick a real address on a domain you control (for example `support@playracehorse.com`). **It must actually receive mail before you submit** (owner checklist item 10: create the mailbox, send it a test, and reply). App Review checks that the support URL/email works. Must look like `name@domain.tld`. |
| `VITE_LEGAL_MINIMUM_AGE` | **DECIDE** | The minimum age to create an account, as a plain number (e.g. `13`). | A policy decision, and it must agree with the **age rating answers you give in App Store Connect** (owner checklist item 3 area, O3 in `LAUNCH_STATUS.md`) and with what the privacy text promises. Many services use 13 in the US; other regions differ and you may want legal advice. I cannot choose this for you. Whole number from 1 to 120. |
| `VITE_LEGAL_POLICY_EFFECTIVE_DATE` | **DECIDE** | The date the current Privacy Policy and Terms take effect, printed as text. | Use the date you publish them (normally the day the website pages and the app go live together), written as `1 January 2027`. The guard needs something JavaScript can read as a date. |
| `VITE_LEGAL_POSTHOG_LOCATION` | **DECIDE** + a setting | `derived` or `discarded`: does PostHog work out an approximate location from players' IP addresses? | Today the truthful answer is `derived` (PostHog's default). To choose `discarded`: in PostHog, open the production project, Project settings, find **Discard client IP data**, turn it on, save; then write `discarded`. **Never write `discarded` unless that switch is on**, or the Privacy Policy is false. Related Apple question (owner checklist item 16, "Coarse Location vs the policy"): answer App Privacy consistently with this choice. |

## B. The production values
| Variable | Kind | Where | Steps |
|---|---|---|---|
| `VITE_SERVER_URL` | **FIXED** | Production game server | Type exactly `https://racehorse.onrender.com`. The guard refuses any other value (including localhost). If you ever move the server, the guard and this doc change together in code first. |
| `VITE_SUPABASE_URL` | **FIND** (guard-fixed) | Supabase, production project | Supabase dashboard, the **production** project, Project Settings, **API**, "Project URL". It must be `https://fisfadjqllojdzibcdfx.supabase.co`; the guard refuses the dev project (`nwodvcmlmailtgjblphu`) and anything else. |
| `VITE_SUPABASE_ANON_KEY` | **FIND** | Same page | Project Settings, **API**, under "Project API keys" copy the key labelled **anon / public**. **Not** `service_role` (that one is secret and the guard stops you if you paste it). It is a long text starting `eyJ`; the guard decodes it and checks it says role `anon` and belongs to the production project. |
| `VITE_POSTHOG_KEY` | **FIND** | PostHog, production project | PostHog, switch to the production project, Project settings, "Project API key". It starts with `phc_`. (If you have not created a production PostHog project yet, that is a decision first; the build requires this key.) Optional `VITE_POSTHOG_HOST`: only if your project is on the EU or another host; a full `https://...` address; otherwise leave unset. |
| `VITE_SENTRY_DSN` | **FIND** | Sentry, the web client project | Sentry, the project that receives the web/app client errors, Project Settings, **Client Keys (DSN)**, copy the DSN. It looks like `https://<key>@<org>.ingest.us.sentry.io/<number>`. Use the production project's DSN, not a test one. |
| `VITE_ENABLE_TOURNAMENTS` | **DECIDE** | Product decision | Must be written explicitly as `true` or `false`. Default recommendation: `false` for the first App Store build (the tab is then hidden in the app). Turn on only when the tournament launch gate has passed on the web and you want it in the app. |
| `VITE_ENABLE_REVIEW` | **DECIDE** (optional) | Product decision | Leave `false` (or unset) unless post-game review has been checked on a phone against production; `docs/ops/ios-release-build.md` explains. |
| `VITE_ENABLE_GUEST_PLAY`, `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` | **DECIDE** (optional) | Product decision | The example file sets both `false`. Leave as is for the first build. |

## C. Things the guard refuses (so you do not hit them by surprise)
- Any `VITE_*` value pointing at `localhost`, `127.0.0.1` or the dev Supabase project; any name containing SERVICE, SECRET, PRIVATE or PASSWORD; any service-role key.
- Debug switches: `VITE_E2E_ADMIN_BYPASS`, `VITE_E2E_ANALYTICS_CAPTURE`, `VITE_DEBUG_DAILY_FRITZ`, `VITE_DEBUG_HAND_LIFECYCLE`, `VITE_DEBUG_BOT_MATCH`, `VITE_FAIRNESS_LOG`, `VITE_ENABLE_SPECTATOR_MODE` must be unset or false.
- `VITE_RUM_SAMPLE_RATE` (speed measurements): leave it unset. If set it must be `0` or the rate the privacy text states (currently one in four).
- It then also scans the finished app bundle for dev or localhost addresses and service-role keys before copying it into the iOS project.

## D. How to run it once the values are in
1. `cp client/.env.ios.example client/.env.ios`, fill in section A and B.
2. `cd client && npm run build:ios`. A refusal prints exactly which value is wrong and stops before anything is copied.
3. Then Xcode: signing team, Archive, Validate, upload (`docs/ops/ios-release-build.md`, owner checklist items 13 to 15).
4. Tell me when the file is ready; I run the first `npm run build:ios` (owner checklist item 14), I never see the values themselves unless you paste them, and **do not paste the anon key or DSN into chat if you can avoid it**: tell me "done" and I will run the build locally.

Not verified: the real build has never run past the first guard; the support address and PostHog/Sentry projects were not checked by me (no access); the age and entity values are your decisions.
