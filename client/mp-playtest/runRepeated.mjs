#!/usr/bin/env node
/**
 * Run every scenario N times (default 10) in ONE boot of the local stack and print the flakiness report.
 *   node mp-playtest/runRepeated.mjs [repeats]     (npm run e2e:mp-playtest:flaky --prefix client)
 * Local only. Takes roughly 8 to 10 minutes per repeat.
 */
import { spawnSync } from 'node:child_process';
const n = Number(process.argv[2] ?? 10);
const json = 'test-results/mp-playtest-repeat.json';
const run = spawnSync('npx', ['playwright', 'test', '-c', 'playwright.mp-playtest.config.ts', `--repeat-each=${n}`], { stdio: 'inherit', env: { ...process.env, MP_PLAYTEST_JSON: json } });
const rep = spawnSync(process.execPath, ['mp-playtest/report.mjs', json], { encoding: 'utf8' });
process.stdout.write(rep.stdout);
process.exit(run.status ?? 1);
