# Staging measurement plan (owner steps)

Purpose: measure the launch-day limits on something shaped like production, without touching production. Today every capacity number in `docs/CAPACITY_2026-12.md` comes from one busy laptop and a local stand-in database; the first breaking point (Daily Fritz, between 300 and 400 simultaneous starters) is a laptop number. This plan makes a **throwaway copy** of the server and a **throwaway Supabase project**, runs the same harness against it, and tears everything down.

**Every price, limit and menu name below is "verify": read it on the vendor's page the day you do this.** Nothing here touches the production Render service, the production Supabase project, the production domain or any production key.

## Cost ceiling
Hard ceiling **US$25 in total** for the whole exercise (verify against the current prices), and **everything deleted within 24 hours**. Render bills a service by the time it exists (verify the proration); a Supabase project on the free plan costs nothing but a free organisation allows only a limited number of active projects (verify), and a paid project is billed by the hour (verify). If any price shows more than the ceiling, stop and do not create it.

## Part 1: what you create (about 40 minutes)
1. **Throwaway Supabase project.** Supabase dashboard, New project, name `racehorse-staging-throwaway`, any region **close to your Render region**, a database password you will not reuse (verify plan and region choice). Do **not** use the dev project and never reuse the production one.
2. **Give it production's shape.** Follow `docs/ops/dev-supabase-project.md` section 2 (schema-only dump of production's `public` schema, read-only on production, applied to the new project) and take the reference data only. No player rows. If you prefer not to read production at all, use the repo's schema instead: `server/scripts/setupIdentityAuditDb.sh` builds every `supabase/*.sql` and migration into a database you point it at; apply it to the new project's database URL (verify that your Supabase plan lets you connect with `psql`).
3. **Throwaway Render service.** Render dashboard, New, Web Service, connect the same GitHub repo, name `racehorse-staging`, branch `main`, **the same instance type, region and plan as production** (read them on the production service's Settings page: the plan is the point of the exercise; verify what each costs). Copy the build and start commands from the production service. Set the environment variables from the production service **except** these, which point at the throwaway: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `VITE_SUPABASE_ANON_KEY` (the throwaway project's own), and leave unset: `ADMIN_SECRET`, `SENTRY_DSN`, anything that sends mail or posts to a real chat, `TOURNAMENT_SCHEDULER_ENABLED` (set to `false`). Set the production flags you want to measure the same as production: `DAILY_FRITZ_TRANSACTIONAL_COMMANDS=true`, `LIVE_SESSION_LOG_ENTRIES=true` (S1). Turn off auto-deploy for this service.
4. Wait for deploy. Check `https://racehorse-staging.onrender.com/healthz` shows `db: ok` (use the URL Render shows you).
5. **Tell me the staging URL and that it is up.** Do not send keys. The agent writes the load credentials into the harness itself only if you create a test key for the throwaway project and put it in a local file you point it at; otherwise run the commands below yourself.

## Part 2: what is run there
The same harness as the laptop runs, against the staging URL, from a machine that is **not** the server (your laptop on wired or good Wi-Fi is fine, but the numbers include the network; say so in the result):
- Daily Fritz spike at 100, 200, 300, 400, 600 simultaneous starters (`server/scripts/loadtest/dfSpike.ts`, with `--think-ms 5000` for human pace and again with `--think-ms 300`).
- Quick Match pairing at 200, 400, 800, 1,600 waiting (`quickMatchLoad.ts`).
- Quick Match followed by real moves at 400 and 800 (item 6d of the capacity work, when built).
- A restart under load (the ranked restart chaos script) to read how long Render's restart takes with live rooms.
The harness drives the local stack by default (unchanged). For this exercise `dfSpike.ts` and `quickMatchLoad.ts` also accept `--target-url https://<staging host>` (or `LT_TARGET_URL`), described in "Part 4" below. **That mode has been written and unit-tested for its guard only; it has NOT been run against anything hosted.** Per-IP limits on the hosted server apply to the harness (it sends a `CF-Connecting-IP` header per synthetic player, which the hosted server may ignore): read the 429 counts in the result (verify).
What to read from Render's own metrics (the service's Metrics tab): CPU, memory and instance restarts during each run (verify what the dashboard shows on your plan).

## Part 3: tear down (do it the same day)
1. Render: the `racehorse-staging` service, Settings, Delete Web Service (verify the exact menu). Confirm it no longer appears and that no disk or add-on was created with it.
2. Supabase: the throwaway project, Project Settings, General, Delete project. Confirm it is gone and that no paid add-on remains.
3. Delete any local files that hold its URL or keys (`rm` the env file; check shell history for pasted keys).
4. Check the next invoices (Render, Supabase) show nothing from these two, and write the measured cost in the result.

## What stays untouched
Production Render service, production Supabase project, production Vercel deployment, every production environment variable, the dev Supabase project, GitHub secrets.

## Not verified here
Prices, plan limits, menu names, whether Render's free or starter plan sleeps or limits connections the same way as your production plan (read it), and whether the harness numbers over the internet are comparable to the loopback numbers (they are not: expect more latency).

## Part 4: running the harness against the throwaway (added in the hosted-target PR; base plan #686)
**None of this section was run by the agent that wrote it.** It wrote the code, the guard unit tests (against a fake loopback server) and these words. Every price, limit, menu name and plan name here is "verify".

### 4.1 Environment (names only; set them in your shell, never in a file in the repo, never in chat)
| Variable | What |
|---|---|
| `LT_TARGET_URL` or `--target-url` | `https://<throwaway Render host>` |
| `CHAOS_CONFIRM_THROWAWAY` | the **exact host** of that URL (no `https://`, no path), e.g. the host Render shows you |
| `THROWAWAY_SUPABASE_URL` | the throwaway project's URL |
| `CHAOS_CONFIRM_THROWAWAY_SUPABASE` | the **exact host** of that URL |
| `THROWAWAY_SUPABASE_SERVICE_KEY`, `THROWAWAY_SUPABASE_ANON_KEY` | the throwaway project's own keys |

The guard (`server/scripts/loadtest/targetGuard.ts`) refuses: a non-https non-loopback target; a host that is not exactly the confirmed one (a prefix, suffix or substring does not count); any production host (`racehorse.onrender.com`, `playracehorse.com`, their subdomains, the production Supabase project) **even if you confirm it** (production cannot be confirmed); a key whose project is production. It prints the target and the confirmation before doing anything. Result files record the host, never a key. Accounts, passwords and tokens exist only in memory.

### 4.2 Commands (run from `server/`, one at a time)
```
node --import tsx scripts/loadtest/dfSpike.ts --target-url https://<host> --seed-users --players 100 --ramp-seconds 10 --think-ms 5000 --out <empty folder>
node --import tsx scripts/loadtest/quickMatchLoad.ts --target-url https://<host> --seed-users --players 200 --ramp-seconds 60 --out <empty folder>
```
`--seed-users` is required (it creates N+1 throwaway accounts on the throwaway Supabase project, signs them in, and deletes them at the end; `--keep-users` skips the deletion, then deleting the project removes them). In hosted mode the harness does not start a server, does not touch a database or run SQL, and reports no server CPU or memory: read those from Render's Metrics tab (4.4). Tokens last about an hour (verify): split long runs.

### 4.3 URL-length probe (read-only, throwaway Supabase only)
Purpose: the server sends `id=in.(...)` lists to Supabase REST; find the request-line length at which the hosted gateway first answers non-2xx, to compare with the batch sizes the server uses.
```
THROWAWAY_SUPABASE_URL=... THROWAWAY_SUPABASE_ANON_KEY=... CHAOS_CONFIRM_THROWAWAY_SUPABASE=<exact host> \
  node --import tsx scripts/loadtest/urlLengthProbe.ts --out <file>.json
```
It issues `GET /rest/v1/profiles?select=id&id=in.(<N random uuids>)` for N = 50, 100, 200, 300, 350, 400, 500, 800, prints the status and the request-line length of each, and stops at the first non-2xx. Read-only, writes nothing, matches no user, refuses production hosts itself. Write the "first non-2xx at N ids / L bytes" line in the result. (Use `--key service` to use the service key instead; an anon key may see no rows, which does not matter for a status check.)

### 4.4 Check the real Render plan's memory (do this before the run)
1. Render dashboard, the **production** service, Settings (verify the exact name): note the **instance type** (plan name). Read only; change nothing.
2. On Render's pricing / instance-types page (verify) find that instance type's **memory (RAM) limit** in MiB or GiB.
3. Compare with the laptop measurement: **625 MiB resident / 467 MiB heap at 800 simultaneous players** (docs/CAPACITY_2026-12.md, section 13.4 of the capacity work; that section is not in every branch's copy of the doc: verify the numbers against your copy).
4. If the limit is **below about 1 GiB** (headroom for the 625 MiB plus the Node and socket overhead a laptop run does not show), the server can be killed for running out of memory at the launch peak. Do not guess: during the staging run open the throwaway service's **Metrics** tab, Memory graph (verify), and read the highest value and any "restarted / out of memory" event for each run. Report those numbers; the owner decides about a bigger instance (verify price).
5. Staging must use the same instance type as production for this to mean anything (Part 1, step 3).

### 4.5 Create the throwaway, in this order
1. Supabase: create `racehorse-staging-throwaway` (Part 1, steps 1 and 2). Note the project URL, the anon key and the service key from Project Settings, API (verify). These go only into your shell variables above.
2. Render: create the web service `racehorse-staging` (Part 1, step 3). Set its environment variables, **names only here**: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `VITE_SUPABASE_ANON_KEY` (the throwaway project's values), `TOURNAMENT_SCHEDULER_ENABLED=false`, `DAILY_FRITZ_TRANSACTIONAL_COMMANDS=true`, `LIVE_SESSION_LOG_ENTRIES=true`, plus whatever production sets that the server needs to boot, **except** `ADMIN_SECRET`, `SENTRY_DSN` and anything that mails or posts. Auto-deploy off.
3. Wait for `/healthz` to show `db: ok` on the staging host.
4. In your shell set the variables in 4.1 (host values copied exactly), run 4.3, then 4.4 steps 1 to 4, then 4.2.

### 4.6 Tear down, in this order (same day; Part 3 has the rest)
1. Confirm the harness printed "synthetic accounts deleted" (or that you used `--keep-users`).
2. Render: delete the `racehorse-staging` service first (so nothing writes to the database), then confirm it is gone and no disk or add-on remains.
3. Supabase: delete the `racehorse-staging-throwaway` project (this also removes any leftover accounts), confirm it is gone.
4. Unset the variables (`unset CHAOS_CONFIRM_THROWAWAY CHAOS_CONFIRM_THROWAWAY_SUPABASE THROWAWAY_SUPABASE_URL THROWAWAY_SUPABASE_SERVICE_KEY THROWAWAY_SUPABASE_ANON_KEY LT_TARGET_URL`), close the shell, and check shell history for pasted keys.
5. Check the next Render and Supabase invoices (verify) and record the real cost.

### 4.7 Not verified
The hosted mode, the account seeding and deletion against a real Supabase project (profile column names and any trigger on signup are assumed from the local harness), the probe against a real gateway, every price and limit above, and whether Render's host honours the harness's per-player IP header (it probably does not: expect the per-IP limits to bite; read the 429 counts).
