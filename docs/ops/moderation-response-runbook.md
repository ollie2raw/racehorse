# Moderation: what to do with a player report

The Terms and the Support page say: "We review every report and aim to act on it within 24 hours." Only you can read or act on reports. Everything here is
**owner only**. Engineering has no database access. Never put a name, id or email address from a report in the repo, a PR or a chat.

## Every day (2 minutes)

1. Check the support mailbox.
2. Open supabase.com, the production project, **SQL Editor**. Paste and press **Run** (reads only):

```sql
select r.id, r.created_at, now() - r.created_at as age, r.category, r.source,
       r.reported_user_id, pr.username as reported_username
from public.user_reports r
left join public.profiles pr on pr.id = r.reported_user_id
where r.status = 'open'
order by r.created_at asc
limit 50;
```

No rows: done. A Sentry email ("new player report") is only a nudge and can miss some in a burst, so still look daily
(set it up once: [moderation-rollout/README.md](moderation-rollout/README.md), "Turn the Sentry message into an email").

## Decide

Open `https://playracehorse.com/players/<reported_username>`. A report has no typed text: only the reason and whether it came from a profile or a match.

| You find | Do |
|---|---|
| Nothing wrong | Mark handled as `no_action` |
| An offensive, hateful, sexual or impersonating username | Change a username (below). If it is severe, remove the account |
| Harassment, threats or cheating | Email the player a warning, or remove the account if severe (the Terms allow this without warning) |

There is **no** suspend, ban or rating reset tool. Your only actions are: nothing, email the player, remove the account.

## Change a username

**There is no safe, tested way for you to change another player's username.** Do not edit the `profiles` table and do not write your own SQL.

1. Supabase, **Authentication**, **Users**: search for the `reported_user_id` to find their email address.
2. From the support mailbox, ask them to change it: Home, account button (top right), **Settings**, Handle, **Save**.
3. Check the same day. If the name is still offensive at the 24-hour mark, remove the account.

## Remove an account

Permanent. It does not stop the person signing up again.

1. **First** write a private note outside the repo: date, username, reason, what you did. Removing the account also deletes the reports about it and by it.
2. Supabase, **Authentication**, **Users**, search for the `reported_user_id`, open it, **Delete user**, confirm. (Screen labels not checked; this has no recorded run on production. If it shows an error, stop and tell engineering.)
3. Deleting here skips a step the in-app Delete account does: old match logs can still show the name. Run step 4 of
   [anonymise-deleted-player-owner-steps.md](anonymise-deleted-player-owner-steps.md) (it changes data; safe to repeat).

## Mark handled

Not needed if you removed the account (the report is gone). Otherwise paste the report `id`, choose `actioned` or `no_action`, and **Run**. One row back means it worked.

```sql
update public.user_reports
   set status = 'no_action',   -- or 'actioned'
       handled_at = now()
 where id = '<report id>'
   and status = 'open'
returning id, status, handled_at;
```

To count late ones, use "Measure the 24-hour aim" in [moderation-verification-pack.md](moderation-verification-pack.md) section 4a.

## When you are away

**There is no cover today.** No one else is set up to read or act, and nothing acts automatically. If you skip a day, the 24-hour aim can be missed.

- Before a trip: turn on the Sentry email, and check you can sign in to Supabase on your phone (not tested).
- During App Review and launch week: read daily, no exceptions.
- Decide once: accept this, or name a second person and give them Supabase access (a settings change only you can make).
