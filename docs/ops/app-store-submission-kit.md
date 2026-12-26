# App Store submission kit (iOS 1.0): review-readiness audit, one page to work from

Written 2026-12-21. This page audits the app against the App Review Guidelines, answers the 4.2 and 4.8 questions with evidence, and lists what you must supply.
It points to the detailed drafts that already exist in `docs/ops/app-store-candidate/` instead of copying them, and says where those drafts need a change.
Nothing was submitted; no one has run the signed-in app on a real iPhone (see section 8).

**Where the guideline wording comes from.** I fetched `https://developer.apple.com/app-store/review/guidelines/` on 2026-12-21 (HTTP 200). Sections **1.2** and **2.1** came back word for word.
For **4.2, 4.8 and 5.1.1** the fetch returned a machine summary, not the verbatim text, so their wording below is a summary and **must be checked against the live page before you rely on exact phrasing**.
The page reported a "last updated" date of 16 October 2026; I did not see that date in the verbatim part, so confirm it on the page. Anything I add from memory is marked *(memory)*.

## 1. Verdict by guideline
| Guideline | Verdict | Why (evidence) | Still open |
|---|---|---|---|
| **1.2 User-generated content** | Likely fine, **one live proof missing** | The app has no free-text chat and no uploads (owner answer 2026-12-26: usernames only, with report, block and filter): players use preset emotes; usernames pass a policy filter at sign-up and rename (DB trigger `profiles_username_policy`); Report and Block exist on other players' profiles and in a match (`PlayerSafetyActions.tsx`); published contact is the support page and email. Server rules tested (`server/src/moderation`). | The 14-item live check has **never been run** (`docs/ops/moderation-rollout/owner-live-check-script.md`); the support mailbox must really receive mail (owner checklist 10). Apple's list: filter objectionable material, a report mechanism with timely responses, block abusive users, published contact information. "Timely responses" needs someone reading reports daily (`docs/ops/owner-checklist-db-and-moderation.md`, "Daily: read new reports"). |
| **2.1 App completeness** | **At risk until you act** | Needs: final build, working URLs, no placeholder text, demo account with the back end on. Placeholders exist in the repo until you fill the five legal values (`docs/ops/ios-values-guide.md`); the privacy and terms pages print "[... to be confirmed]" until then. The free Render server sleeps: first answer can take 30 to 60 s, which a reviewer reads as a hang. | Legal values; support mailbox; demo accounts A and B; server awake and Supabase not paused during review; a signed-in walk-through on a device. Quick Match has no bot back-fill, so a lone reviewer can search forever (account B plan, section 6). |
| **4.2 Minimum functionality** | **Moderate risk; arguable** | See section 3. It is a Capacitor wrapper around the web app, but a game that is not a repackaged website. | Owner decision whether to add native value before submitting (options listed, none built). |
| **4.8 Login services** | **Not triggered** | Section 2: email and password only, our own account system; no Apple, Google or social login exists in the code. | Confirm nothing changes before submission. |
| **5.1.1 Data collection and storage** | Mostly in place; **three gaps** | (i) Privacy policy in the app and in the metadata (`/privacy`, in Settings and the native Home footer). (ii) Consent: analytics and speed measurements are described in the policy; PostHog location choice pending (`docs/ops/ios-values-guide.md`). (iii) Minimization and (iv) permissions: the app requests no device permissions (no `NS*UsageDescription` keys). **(v) Account deletion in the app: present** (Settings, Delete account; E2 applied in production 2026-12-21). | Gaps: PostHog person records are not deleted by the in-app deletion (disclosed in the policy; `docs/audits/account-deletion-trace-2026-12-21.md`); the privacy manifest declares **coarse location** as collected for analytics (PostHog derives it from IP): the App Privacy answer and the policy must agree with your `discarded` or `derived` decision; deletion has never been run on production (do it at the end of the moderation live check with a throw-away account). |

## 2. 4.8: which sign-in methods the app offers
Read from the code (`client/src`): `auth.signUp`, `auth.signInWithPassword`, `auth.resetPasswordForEmail`, `auth.updateUser` (change email or password). That is **email and password only**.
- No Sign in with Apple, Google, Facebook or other third-party or social login exists in the code. No magic-link or one-time-code sign-in either.
- Guest play exists in code behind `VITE_ENABLE_GUEST_PLAY` and is **off** in the iOS build (`.env.ios.example`).
- Guideline 4.8 (summary): an app that uses a third-party or social login for its main account must also offer an equivalent privacy-preserving option; it is **not** required when the app uses only the company's own account system. That is this app, so Sign in with Apple does not apply. The notes for App Review already say so (`app-review-notes.md`).
- Consequence: if you ever add Google or Facebook sign-in, Sign in with Apple becomes mandatory and account deletion must also revoke the Apple token.

## 3. 4.2: what the app really uses natively, and what a reviewer sees first
**Native capabilities actually used (from `client/package.json`, `ios/`, and the source):**
| Capability | Real use |
|---|---|
| Capacitor iOS shell (`@capacitor/core`, `@capacitor/ios`) | The app runs the web build inside a WKWebView with the bundle on the device (not loading the website live); no address bar or browser chrome. |
| Haptics (`@capacitor/haptics`) | Game feedback (`client/src/utils/haptics.ts`), with a Settings switch. |
| **Keychain storage: our own native plugin** (`packages/capacitor-keychain-storage`, Swift, in the iOS project through Swift Package Manager) | The sign-in session (access and refresh tokens, PKCE verifier) is stored in the **iOS Keychain**, not in app preferences; old installs are migrated once (`client/src/lib/capacitorAuthStorage.ts`). *Correction 2026-12-22: the first version of this kit said the session lived in `@capacitor/preferences`; that plugin is now only the legacy source for the migration.* This is a real native capability that a plain website in a frame does not have. |
| Orientation lock, device family | Landscape only, iPhone only (`Info.plist`, `TARGETED_DEVICE_FAMILY = 1`). |
| Safe areas and a native layout | A dedicated native landscape layout (`rh-native`, `native-landscape.css`); unfinished features are hidden on native (`hidesComingSoonSurfaces()`), unlike the website. |
| Privacy manifest | `PrivacyInfo.xcprivacy` (declares email, user id, gameplay content, product interaction, coarse location, crash and performance data; no tracking). |
**Not used:** push notifications, camera, microphone, location, contacts, Sign in with Apple, StoreKit or ads, deep links (no `appUrlOpen` handler, no associated domains), offline play (server-authoritative, internet required), widgets, app extensions.

**What a reviewer sees on first launch (code-read; not seen on a device):** the app opens straight to **Home** (the first-visit welcome modal is parked off, `welcomeModalPolicy.ts`): the Daily Fritz and Daily Puzzles cards, the tab bar (Multi, Solo, Social, Learn; no Tournament tab), a "New here?" card for a brand-new player, and a footer with Privacy, Terms and Support. Features that need an account (Daily Fritz progress, multiplayer, Social, Settings' delete) raise the sign-in dialog. A sleeping server can make the first screens slow (see 2.1 above).

**Assessment for 4.2 (my judgement, not Apple's):** the strong points are that it is an interactive game with its own engine and rules rather than a website in a frame, it works as an app (landscape, safe areas, haptics, native session storage, no browser UI), and it offers many distinct modes. The weak point is that the native layer is thin: if a reviewer opens the website and finds the same game, they may ask what the app adds.
Options to reduce the risk, **none built, each an owner decision**: a native Daily Fritz reminder (local notification; adds a permission prompt and a privacy-answer change), a home-screen quick action, richer haptics and sound, a stronger first-run flow (the guided first game already exists). Doing nothing is a defensible choice for 1.0, with the review notes stating the native behaviour plainly.

## 4. Listing text drafts
The final drafts are in `docs/ops/app-store-candidate/store-listing-final.md` (name, subtitle, promotional text, keywords, description, what's new, URLs, categories, age-rating answers) with every claim checked against the build. Summary of the fields you paste:
| Field | Draft | Owner action |
|---|---|---|
| Name / subtitle | Racehorse Dominoes / Daily dominoes strategy | none |
| Category | Games, Board; secondary Strategy | none |
| URLs | Support `https://playracehorse.com/support`, Marketing `https://playracehorse.com`, Privacy `https://playracehorse.com/privacy`, Terms `https://playracehorse.com/terms` | confirm each returns 200 on submission day |
| Copyright | 2026 Oliver Javad Morid | **matches the seller name on the Apple account**; CONFIRMED by the owner 2026-12-24 (Apple legal name, individual) |
| Price | Free, no purchases | confirm countries |
| Age rating | recommended answers in the draft, section 4 | **must agree with the minimum age you choose** (`docs/ops/ios-values-guide.md`) |
Changes needed in the drafts since they were written (2026-12-20): none to the wording itself; add a line to the review notes about what is new (section 5).

## 5. App Review notes
Paste-ready block: `docs/ops/app-store-candidate/app-review-notes.md` section 4 (1,907 of 4,000 characters). Updates to make before you paste it:
1. State the minimum age only once you have decided it (the notes assume 13).
2. Account deletion line: keep "use a new account for this"; once pull request #656 is merged it also says what stays and shows a clear retry on failure.
3. Do not claim moderation is verified until the live check has been run and recorded.
4. Keep "If the first screen takes a few seconds, the game server is waking up; wait up to one minute once", and make it true: Render on a paid always-on plan removes it (owner checklist 6).

## 6. Demo-account plan
Already designed in `app-review-notes.md` section 2; essentials: **A** `review_demo_a` (given to App Review, played in advance so screens are not empty), **B** `review_demo_b` (never given out; you keep it signed in on a second device during the whole review so the reviewer can reach it by room code or Quick Match), **C** throw-away (to test Delete account; reviewers do press it).
Rules from Apple 2.1(a): include the demo credentials in App Review Information and **keep the back end running** during review. If a demo account were impossible Apple allows a built-in demo mode only with prior approval; it is not needed here.
Never reuse the moderation-check accounts as A or B. Never write the password in the repo or in chat.

## 7. What you must supply (assets and facts)
| Item | Spec / detail | Where it stands |
|---|---|---|
| App icon | **1024 x 1024 px**, PNG, sRGB, **opaque (no alpha)**, no rounded corners; brief in `icon-brief.md`; run `generateBrandAssets.mjs` after | missing: the build still has the stock Capacitor icon (owner checklist 11) |
| Screenshots | **6.9-inch iPhone, landscape 2868 x 1320 px**, 3 to 10 images, no alpha; plan and shot list in `screenshot-plan.md`; the app is iPhone-only and landscape-only so no iPad or portrait set | none captured yet; capture from the frozen build with realistic data |
| URLs | Support, Marketing, Privacy (and Terms in the description footer) | live; the support mailbox behind them must work |
| Review contact | your name, a phone number that is answered in US business hours, an email | owner |
| Demo accounts | A's email and password typed into App Review Information only | create and play them first |
| Support mailbox | receives mail and you reply (owner checklist 10) | open |
| Legal values | entity name, support email, minimum age, effective date, PostHog location, then `npm run build:ios` | open (`ios-values-guide.md`) |
| App Privacy answers | must match the privacy manifest and the policy (`app-privacy-answers.md`, `posthog-location-decision.md`) | open decision on location |
| Build | signed archive, uploaded, processed; raise the build number for each upload | needs enrolment, certificates (owner checklist 13 to 15) |
| Export compliance | done in code (`ITSAppUsesNonExemptEncryption = NO`) | confirm App Store Connect asks nothing more |
| Optional | app preview video (not required), promotional text, what's new | drafted |

## 8. What the repo cannot show
- Anything in App Store Connect, Apple's enrolment state, certificates or the seller name.
- That any signed-in screen works on a real iPhone: the simulator cannot send taps in this setup, and the signed-in walk-through (`docs/DEVICE_PASS.md`) has not been done.
- Production behaviour: the live moderation check, account deletion in production, the server being awake, Supabase not paused, the mailbox receiving mail, whether `playracehorse.com` pages return 200 on the day.
- How Apple's reviewers will judge 4.2, and whether the guideline text has changed since the page I fetched.
- The exact current wording of 4.2, 4.8 and 5.1.1 (summary only, see the top of this page).
