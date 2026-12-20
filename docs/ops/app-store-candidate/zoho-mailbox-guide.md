# Support mailbox on Zoho Mail, and Supabase auth email on the same domain

Step by step for `support@playracehorse.com`. Written 2026-12-20. It **starts from the DNS records that already exist** (read from public
DNS that day, no login) and lists only what is still missing. It replaces the provider-neutral choices in
[support-and-smtp-runbook.md](support-and-smtp-runbook.md) §1 and the Resend example in §2 for this domain; that runbook's §3 (auth URLs) and
§4 (tests) still apply. No password, key or SMTP credential belongs in this repo; they are typed into Zoho, Resend and Supabase only.

Provider facts, from public DNS: the domain's name servers are Namecheap's (`dns1/dns2.registrar-servers.com`), mail goes to **Zoho Mail**
(US data centre, `mx.zoho.com`), the website is on **Vercel** (`www` CNAME to `vercel-dns-017.com`, apex A `216.198.79.1`), and a
**Resend** sending domain (`resend._domainkey`, `send.`) is already set up. Which Zoho plan is in use cannot be seen from DNS.

## 1. What exists and what does not

Run `sh docs/ops/app-store-candidate/scripts/check-mail-dns.sh` (reads public DNS only). Result on 2026-12-20:

| Record | Found | Needed for | State |
|---|---|---|---|
| MX `10 mx.zoho.com`, `20 mx2.zoho.com`, `50 mx3.zoho.com` | yes | receiving support mail at Zoho | OK |
| SPF TXT at the apex: `v=spf1 include:zohomail.com ~all` (exactly one) | yes | Zoho sending | OK |
| TXT `zoho-verification=zb…zmverify.zoho.com` | yes | proving the domain to Zoho | OK (the record exists; whether Zoho shows "verified" is only visible in its console) |
| DKIM `zmail._domainkey` (v=DKIM1, rsa) | yes | Zoho signing | OK |
| DMARC `_dmarc`: `v=DMARC1; p=none;` **and** `v=DMARC1; p=none; rua=mailto:support@playracehorse.com; pct=100` | **two records** | DMARC policy and reports | **FAIL: two DMARC records make DMARC invalid; receivers ignore both** |
| DKIM `resend._domainkey` | yes | Supabase auth mail through Resend | OK |
| `send.` SPF (`include:amazonses.com`) and MX (`feedback-smtp.us-east-1.amazonses.com`) | yes | Resend's bounce handling | OK |
| Website: `www` CNAME and apex A to Vercel | yes | site and legal pages | OK (not mail) |
| CAA, MTA-STS, TLS-RPT, BIMI | none | optional hardening | not needed for launch |

### The one DNS defect, and its fix

At Namecheap: Domain List > `playracehorse.com` > Manage > **Advanced DNS** > Host Records. Delete the TXT record on host `_dmarc` whose
value is the bare `v=DMARC1; p=none;` and keep the one that has `rua=mailto:support@playracehorse.com`. Re-run the script until it
prints `exactly one DMARC record`. DNS changes can take up to an hour to appear at every resolver (Namecheap's own TTL: usually minutes).
Leave the policy at `p=none` for now (monitoring only) as the runbook says; tighten it only after weeks of clean reports.

## 2. Still to do inside Zoho (cannot be seen from DNS)

Do these in <https://mailadmin.zoho.com> (Zoho Mail Admin Console), signed in as the domain admin.

1. **Domain status.** Domains > `playracehorse.com` should read *Verified*, with MX, SPF and DKIM ticked. If DKIM is not ticked, open the
   DKIM tab, select `zmail`, and press Verify (the record is already in DNS, the check just has to run).
2. **The mailbox.** Users > Add User, or the existing admin user, with the address `support@playracehorse.com`. Confirm this mailbox (or an
   alias of it) exists: DNS only proves mail is *routed* to Zoho, not that `support@` is a valid recipient, and the live support page tells
   players to write to it ("Email support@playracehorse.com ...").
3. **Aliases (recommended).** On the support user add aliases `review@` (for the App Review demo accounts: [app-review-notes.md](app-review-notes.md))
   and `no-reply@` (the Supabase sender in §3). Aliases cost nothing and keep the personal inbox out of the loop.
4. **Reply-from.** Reply from `support@` (Zoho sends as the mailbox) so replies do not expose a personal address; check the From line in a test.
5. **Plan limits.** Confirm which plan the account is on and that it allows webmail plus the phone app for this mailbox. Free tiers have
   restricted IMAP/POP and SMTP access; web and app access are enough for a support inbox. *(Unverified: Zoho's current plan terms; read the plan page.)*
6. **Two-factor sign-in** on the admin account, and a recovery address that is not on this domain.

## 3. Supabase custom email through Resend (auth emails: reset, email change)

Supabase's built-in mailer is for testing and may not reach ordinary addresses. Resend's DNS records are already in place; what is not
visible from outside is whether Resend shows the domain **Verified** and whether Supabase is already switched to it.

At Resend (<https://resend.com/domains>): the `playracehorse.com` domain should be **Verified** with SPF and DKIM green. If it says *Pending*,
open it and press Verify (the records exist). Create an API key / SMTP password restricted to sending; keep it only in Resend and Supabase.

In Supabase (production project) > Authentication > **SMTP Settings** > Enable custom SMTP:

| Field | Value |
|---|---|
| Sender email | `no-reply@playracehorse.com` (a Zoho alias from §2.3, so a bounce or reply is not lost) |
| Sender name | `Racehorse` |
| Host | `smtp.resend.com` |
| Port | `465` (SSL) or `587` (STARTTLS) |
| Username | `resend` |
| Password | the Resend key (typed into Supabase only) |

Then Authentication > Rate Limits: raise "emails sent per hour" above the low built-in value (for example 100, inside Resend's quota), and
check Authentication > URL Configuration is as in the runbook §3 (Site URL `https://playracehorse.com`; redirect URLs for the apex and `www`;
never `capacitor://localhost`). Email templates must read as Racehorse and use `{{ .ConfirmationURL }}`.

## 4. Tests (record date and result; use an outside mailbox, not a team address)

| # | Test | Pass looks like |
|---|---|---|
| 1 | `sh docs/ops/app-store-candidate/scripts/check-mail-dns.sh` | `ALL REQUIRED RECORDS OK` |
| 2 | Send from an outside address (for example a personal Gmail) to `support@playracehorse.com` | arrives in the Zoho inbox within a minute, not in spam |
| 3 | Reply from Zoho | the outside address receives it from `support@playracehorse.com`; in Gmail "Show original" shows `SPF: PASS`, `DKIM: PASS`, `DMARC: PASS` |
| 4 | From the iOS app (or the website) request a password reset for an outside address with an account | the mail arrives from `Racehorse <no-reply@playracehorse.com>`, headers `spf=pass`, `dkim=pass` |
| 5 | Open its link | lands on `https://playracehorse.com/...`; the new password works in the app |
| 6 | Settings > change email | confirmation arrives at the new address; the change completes |
| 7 | Send `support@` a message from the address of a test account asking for a copy of its data | it is answered by a person (the support page promises this) |

## 5. When this is done

- [ ] DMARC defect fixed and the script is all green.
- [ ] `support@` receives mail and replies from the same address (tests 2-3).
- [ ] Supabase sends auth mail through Resend (tests 4-6).
- [ ] The support URL on the App Store record (`https://playracehorse.com/support`) shows the same address (it does today).
- [ ] Mark item 5 in [README.md](README.md) §1 done, with the date.

## 6. Not verified

Zoho console state (domain verified, mailbox exists, plan), Resend domain status, Supabase SMTP settings and rate limits, and Zoho's
current SPF wording (the live record uses `include:zohomail.com`, which Zoho documents for the US data centre; confirm it matches the
value Zoho Admin shows under Domains > Email Configuration > SPF).
