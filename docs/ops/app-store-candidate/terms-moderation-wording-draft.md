# Terms and report-response wording: DRAFT for owner approval (launch item E4)

**Status: proposal only. `client/src/legal/legalContent.mjs` is NOT changed by this PR, and nothing here is live.** The text below
is for you to approve, edit or reject. Once approved, engineering applies it in a separate PR (the legal text is shared by the
website and the app, so it ships to both; the effective date moves with it).

## Why

App Review Guideline 1.2 (user-generated content) expects a way to report content and block users, published contact information, and
timely action on reports. Racehorse's user-generated content is limited to usernames, reactions and friend requests, and report and
block already exist in the product (profile, and in a live match). Two gaps in the Terms, from `legalContent.mjs` as of 2026-12-17:

1. The `conduct` section never says objectionable content and abusive behaviour are not tolerated. (Apple's UGC rule is usually
   described as requiring terms "that make clear there is no tolerance for objectionable content or abusive users": **Unverified**,
   from memory of the guideline text; check the current App Review Guidelines before relying on the exact phrase.)
2. The `conduct` section says: "We review reports, but we cannot promise a particular outcome or response time." That is the
   opposite of a timely-response commitment, and a reviewer reading it will notice.

## Proposed text

### A. Terms, section "How to treat other players" (`conduct`)

Add as a new first paragraph:

> Racehorse has no tolerance for objectionable content or abusive behaviour. That includes harassment, threats, hateful or sexual
> usernames, and anything else that makes the game unsafe or unwelcome for other players.

Keep the existing paragraph beginning "Racehorse is a competitive game; keep the competition in the game." unchanged.

In the last paragraph, replace the final sentence

> We review reports, but we cannot promise a particular outcome or response time.

with **one** of these (decision R below):

- **Option 24h:** "We review every report and aim to act on it within 24 hours. We cannot promise a particular outcome, and we do not tell you what action we took against another player."
- **Option 48h:** "We review every report and aim to act on it within 48 hours. We cannot promise a particular outcome, and we do not tell you what action we took against another player."
- **Option 1 business day:** "We review every report and aim to act on it within one business day. We cannot promise a particular outcome, and we do not tell you what action we took against another player."

### B. Terms, section "Suspension and termination" (`enforcement`)

Add at the end:

> Where it is needed to protect other players, we may remove content (such as a username) or suspend or close an account without
> warning. A player who seriously or repeatedly breaks the conduct rules can lose their account permanently.

### C. Support page: how to report (one short paragraph, wording for the existing support section)

> To report a player, open their profile and choose Report, or choose Report from the reactions menu during a match. You can also
> block them from their profile. If you need to reach us about a report or anything else, write to the support address on this
> page. We aim to act on reports within [24 hours / 48 hours / one business day: the same choice as in A].

### D. App Review notes (not public; goes in the App Review Information field)

> User-generated content is limited to usernames, preset reactions and friend requests. Players can report (fixed categories, from
> a profile or during a match) and block other players. Usernames are filtered automatically and reviewed on report. Our Terms state
> there is no tolerance for objectionable content or abusive behaviour, and that we aim to act on reports within [R]. Support
> contact is published in the app (Settings, Support).

## Decisions I need from you

| # | Decision | My recommendation |
|---|---|---|
| R | Which response time can you **actually keep**, from launch day, including weekends? | 24 hours only if you will check reports every day; otherwise choose 48 hours or one business day. A promise you miss is worse than a longer one. Apple's expectation is Unverified; confirm it in the current guidelines |
| W | Who reads reports, and how? Today reports are rows in `public.user_reports`, and **nothing alerts anyone when one arrives** | Until an alert exists, a once-a-day read-only check, for example `select created_at, category, source from public.user_reports where created_at > now() - interval '1 day' order by created_at desc;` (a person reads it in the SQL editor), and a named owner for it. An email alert would be a small server change that engineering can propose separately |
| T | Is "without warning" in B acceptable to you? | Yes for the protective cases it describes; it matches how the existing section already lets us remove results and close accounts |
| S | The wording says "we do not tell you what action we took against another player". Is that the policy? | Yes: it avoids revealing moderation outcomes and avoids disputes; change it if you plan to send reporters an outcome email |

## Consistency with the rest of the product (checked in code, 2026-12-17)

- Report categories and the report and block flows match the text: four fixed categories, no free text (`moderationTypes.ts`).
- The Privacy Policy already says reports are kept "to enforce blocks and review reports", and that deleting an account removes
  reports you filed, reports about you, and blocks in either direction. Note the consequence: a player who is reported can delete their
  account and the reports about them go with it. That is a policy choice already published; it is not changed here.
- The support address shown in the Terms and Privacy pages must receive mail before submission (launch item O6): the response-time
  promise depends on it.
- Not checked: whether the support page has an existing "how to report" paragraph to extend (C assumes it can take one), and how the
  legal text is covered by tests (engineering checks that when applying the change).

## When approved, engineering will

1. Apply A to C in `legalContent.mjs`, move the effective date, update any legal-content tests, and run the legal release guard.
2. Update the App Review notes template (D) in `docs/ops/app-store-candidate/store-listing-draft.md` with the chosen time.
3. Close launch item E4 in `docs/LAUNCH_V1.md`.
