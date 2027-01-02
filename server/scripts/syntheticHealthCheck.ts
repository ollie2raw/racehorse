/**
 * Runs the synthetic production health check once (see server/src/ops/syntheticHealthCheck.ts and docs/ops/synthetic-health-check-owner-steps.md).
 * Exit code 1 when any check fails, so a scheduled GitHub Actions job fails (and GitHub emails the people watching the repository).
 * One retry after 20 seconds absorbs a single blip; a second failure is reported.
 *
 *   SYNTHETIC_SERVER_URL=https://racehorse.onrender.com SYNTHETIC_SITE_URL=https://playracehorse.com \
 *   [SYNTHETIC_SUPABASE_URL SYNTHETIC_SUPABASE_ANON_KEY SYNTHETIC_EMAIL SYNTHETIC_PASSWORD]  node --import tsx scripts/syntheticHealthCheck.ts
 */
import { appendFileSync } from 'node:fs';
import { runSyntheticChecks, summariseSyntheticChecks, syntheticCredentialsPresent, type SyntheticConfig } from '../src/ops/syntheticHealthCheck';

const env = process.env;
const config: SyntheticConfig = {
  serverUrl: env.SYNTHETIC_SERVER_URL || 'https://racehorse.onrender.com',
  siteUrl: env.SYNTHETIC_SITE_URL || 'https://playracehorse.com',
  supabaseUrl: env.SYNTHETIC_SUPABASE_URL || undefined,
  anonKey: env.SYNTHETIC_SUPABASE_ANON_KEY || undefined,
  email: env.SYNTHETIC_EMAIL || undefined,
  password: env.SYNTHETIC_PASSWORD || undefined,
};
// Keep the secret out of any log line, whatever happens.
for (const secret of [config.password, config.anonKey, config.email]) if (secret) console.log(`::add-mask::${secret}`);

async function attempt() { return summariseSyntheticChecks(await runSyntheticChecks(config)); }

async function main() {
  let result = await attempt();
  if (!result.ok) {
    console.log(`first attempt failed:\n${result.lines.join('\n')}\nretrying once in 20 s`);
    await new Promise((r) => setTimeout(r, 20_000));
    result = await attempt();
  }
  console.log(result.lines.join('\n'));
  if (!syntheticCredentialsPresent(config)) console.log('::warning::signed-in checks were skipped: the SYNTHETIC_* secrets are not set (see docs/ops/synthetic-health-check-owner-steps.md)');
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `## Synthetic health check: ${result.ok ? 'passed' : 'FAILED'}\n\n\`\`\`\n${result.lines.join('\n')}\n\`\`\`\n`);
  if (!result.ok) { console.error('::error::synthetic health check failed'); process.exit(1); }
}
main().catch((error) => { console.error(`::error::synthetic health check crashed: ${error instanceof Error ? error.message : String(error)}`); process.exit(1); });
