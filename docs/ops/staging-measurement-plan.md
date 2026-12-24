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
The harness today drives a local stack (gateway on loopback); pointing it at a hosted Supabase and a hosted server needs a small change (a `--base-url` and a real service key instead of the counting gateway). That change has **not** been made; it is the first task once the staging URL exists, and it will refuse any URL that is not the one you name.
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

**Status: deferred to the spend gate (owner ruling 2026-12-24).** Nothing in this plan is to be created until the product is marketing-ready.

## Smoke and recovery drills on the same staging service
Once the staging service is up, run the one-page smoke first (`docs/ops/staging-smoke.md`, which reuses `client/scripts/postDeployCheck.mjs`), then the load runs above. The scenarios and pass criteria are in `docs/ops/chaos-soak-design.md`; the server rollback rehearsal (R3) is in `docs/ops/rollback-rehearsal.md`. They add no cost beyond the ceiling above and no new infrastructure.
