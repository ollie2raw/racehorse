#!/usr/bin/env node
/**
 * Live moderation surface check (a devtool; NOT part of CI Gate, run by .github/workflows/moderation-live-check.yml on demand).
 *
 * Read-only and account-free. It issues GET requests for the public site, and opens public pages as a signed-out visitor in headless Chromium.
 * It never signs in, never submits a form, never sends a report, never creates an account, and uses no credentials or secrets. Anything that needs
 * a signed-in account is listed as UNREACHABLE and is checked by hand by the owner (docs/moderation-live-check.md).
 *
 *   node client/tooling/moderation-live-check/moderationLiveCheck.mjs [--base-url https://playracehorse.com] [--summary <file>] [--self-test-fail]
 *
 * What it proves (shipped client only; it says nothing about the database, the server or any behaviour):
 *   1. The deployed client bundle contains the report flow, the block flow and the username policy messages.
 *   2. /terms, /support and /privacy render signed out and carry the moderation wording, and show one and the same support address.
 *   3. The sign-up form shows a username field and links the Terms and Privacy Policy.
 * Exit 1 only when a row is FAIL. UNREACHABLE rows never fail the run.
 * --self-test-fail looks for a marker that cannot exist, to prove the script can produce FAIL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../package.json'));
const { chromium } = require('@playwright/test');

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const baseUrl = String(opt('--base-url', 'https://playracehorse.com')).replace(/\/+$/, '');
const summaryFile = opt('--summary', process.env.GITHUB_STEP_SUMMARY || '');
const selfTestFail = argv.includes('--self-test-fail');

const UA = 'racehorse-moderation-live-check (read-only)';
const MAX_FILES = 300;
const MAX_BYTES = 40 * 1024 * 1024;

const rows = [];
const add = (area, check, status, note = '') => rows.push({ area, check, status, note });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. Shipped bundle markers (plain ASCII UI strings; no word lists) ----------
const BUNDLE_MARKERS = [
  ['Report entry point', 'Player safety region', 'Player safety'],
  ['Report entry point', 'report reason prompt', 'Why are you reporting'],
  ['Report entry point', 'reason: inappropriate username', 'Inappropriate username'],
  ['Report entry point', 'reason: harassment', 'Harassment / abusive behavior'],
  ['Report entry point', 'report sent confirmation', 'Report sent. Thanks for letting us know.'],
  ['Block entry point', 'block confirmation text', 'You can unblock later'],
  ['Block entry point', 'blocked confirmation toast', ' is blocked.'],
  ['Block entry point', 'unblock toast', ' is unblocked.'],
  ['Username filter', 'reserved-name message', 'That username is reserved'],
  ['Username filter', 'not-allowed message', 'Try another one.'],
  ['Username filter', 'database rejection mapped to the message', 'username_not_allowed'],
];

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  return { status: res.status, text: res.ok ? await res.text() : '' };
}

async function checkBundle() {
  const area = 'Bundle';
  let html;
  try {
    const r = await fetchText(baseUrl + '/');
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    html = r.text;
  } catch (err) {
    add(area, 'fetch index.html', 'FAIL', String(err?.message ?? err).split('\n')[0]);
    return;
  }
  const queue = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]))];
  if (queue.length === 0) {
    add(area, 'script assets listed in index.html', 'FAIL', 'none found (challenge page or a changed build layout)');
    return;
  }
  const seen = new Set(queue);
  const corpus = [];
  let bytes = 0;
  for (let i = 0; i < queue.length && i < MAX_FILES && bytes < MAX_BYTES; i += 1) {
    let text = '';
    try {
      text = (await fetchText(baseUrl + queue[i])).text;
    } catch {
      continue;
    }
    bytes += text.length;
    corpus.push(text);
    for (const m of text.matchAll(/(?:\.\/|assets\/)([A-Za-z0-9_.-]+\.js)/g)) {
      const p = '/assets/' + m[1];
      if (!seen.has(p)) {
        seen.add(p);
        queue.push(p);
      }
    }
  }
  const all = corpus.join('\n');
  add(area, 'scripts scanned', 'PASS', `${corpus.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB (cap ${MAX_FILES} files)`);
  const markers = selfTestFail ? [...BUNDLE_MARKERS, ['Self test', 'marker that cannot exist', 'zz-no-such-string-zz']] : BUNDLE_MARKERS;
  for (const [what, label, needle] of markers) {
    add(`Bundle: ${what}`, label, all.includes(needle) ? 'PASS' : 'FAIL', all.includes(needle) ? '' : 'string not found in the shipped scripts');
  }
}

// ---------- 2 and 3. Signed-out pages ----------
async function newPage(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: UA });
  // First-visit welcome modal is local state only; the e2e config seeds the same flag.
  await context.addInitScript(() => { try { localStorage.setItem('hasSeenWelcome', '1'); } catch { /* ignore */ } });
  return { context, page: await context.newPage() };
}

const mailtos = (page) =>
  page.evaluate(() => [...new Set([...document.querySelectorAll('a[href^="mailto:"]')].map((a) => a.getAttribute('href').replace(/^mailto:/i, '').split('?')[0].toLowerCase()))].sort());

async function readLegal(browser, route, needles) {
  const area = `Legal page ${route}`;
  const { context, page } = await newPage(browser);
  try {
    const res = await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (res && res.status() >= 400) {
      add(area, 'page loads signed out', 'FAIL', `HTTP ${res.status()}`);
      return null;
    }
    await page.waitForFunction(() => document.body && document.body.innerText.length > 400, null, { timeout: 30000 }).catch(() => {});
    await sleep(500);
    const text = await page.evaluate(() => document.body.innerText);
    if (text.length <= 400) {
      add(area, 'page loads signed out', 'FAIL', 'no page text (challenge page or render failure)');
      return null;
    }
    add(area, 'page loads signed out', 'PASS');
    for (const [label, re] of needles) add(area, label, re.test(text) ? 'PASS' : 'FAIL', re.test(text) ? '' : 'wording not found');
    return { mails: await mailtos(page) };
  } catch (err) {
    add(area, 'page loads signed out', 'FAIL', String(err?.message ?? err).split('\n')[0]);
    return null;
  } finally {
    await context.close();
  }
}

async function checkLegal(browser) {
  const terms = await readLegal(browser, '/terms', [
    ['no-tolerance statement', /no tolerance for objectionable content or abusive behaviou?r/i],
    ['24-hour report aim', /within 24 hours/i],
    ['suspension and termination section', /suspension and termination/i],
    ['permanent loss for serious or repeated breaches', /lose their account permanently/i],
  ]);
  const support = await readLegal(browser, '/support', [
    ['"Reporting and blocking" section', /reporting and blocking/i],
    ['Report and Block named', /\bReport\b[\s\S]*\bBlock\b/],
    ['24-hour report aim', /within 24 hours/i],
    ['reports use fixed reasons, no typed text', /never include text you type/i],
  ]);
  const privacy = await readLegal(browser, '/privacy', [['reports and blocks disclosed', /reports and blocks/i]]);
  const area = 'Contact consistency';
  if (!terms || !support || !privacy) return add(area, 'same support address on /terms, /support, /privacy', 'UNREACHABLE', 'a page did not load');
  const sets = [terms.mails, support.mails, privacy.mails];
  if (sets.some((s) => s.length === 0)) return add(area, 'support address shown as a mail link on all three pages', 'FAIL', 'a page has no mail link');
  const same = sets.every((s) => JSON.stringify(s) === JSON.stringify(sets[0]));
  add(area, 'same support address on all three pages', same ? 'PASS' : 'FAIL', same ? 'address not printed here' : 'the pages disagree');
  const placeholder = sets.flat().some((a) => /\.invalid$|@example\.|ci-validation/.test(a));
  add(area, 'address is not a build placeholder', placeholder ? 'FAIL' : 'PASS', placeholder ? 'a placeholder address is live' : '');
}

async function checkSignup(browser) {
  const area = 'Sign-up surface';
  const { context, page } = await newPage(browser);
  try {
    await page.goto(baseUrl + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const signIn = page.locator('[aria-label="Sign in"]').first();
    await signIn.waitFor({ state: 'visible', timeout: 30000 });
    await signIn.click();
    const toggle = page.getByRole('button', { name: /need an account/i });
    await toggle.waitFor({ state: 'visible', timeout: 15000 });
    await toggle.click();
    const dialog = page.locator('[aria-label="Create account"]').first();
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    // Look only. Nothing is typed into the form and nothing is submitted.
    const hasUsername = (await dialog.locator('input[autocomplete="username"]').count()) > 0;
    add(area, 'username field on the sign-up form', hasUsername ? 'PASS' : 'FAIL');
    const links = await dialog.locator('.auth-modal-legal').innerText().catch(() => '');
    add(area, 'agreement line names Terms and Privacy Policy', /agree to the\s+Terms and\s+Privacy Policy/i.test(links) ? 'PASS' : 'FAIL', links ? '' : 'agreement line not found');
  } catch (err) {
    add(area, 'sign-up form reachable signed out', 'UNREACHABLE', String(err?.message ?? err).split('\n')[0]);
  } finally {
    await context.close();
  }
}

// ---------- Needs an account: listed, never attempted ----------
const NEEDS_ACCOUNT = [
  ['Report on a player profile (/players/<name>)', 'profiles need a signed-in viewer'],
  ['Report and Block in a live match', 'needs two signed-in players'],
  ['Block takes effect (friends, invites, Quick Match)', 'needs two signed-in players'],
  ['Username filter rejects a test name on sign-up', 'would mean submitting the sign-up form'],
  ['Report row arrives and the alert fires', 'needs a real report and database access'],
];
for (const [check, why] of NEEDS_ACCOUNT) add('Needs sign-in', check, 'UNREACHABLE', `${why}; owner checks by hand`);

await checkBundle();
const browser = await chromium.launch();
await checkLegal(browser);
await checkSignup(browser);
await browser.close();

const esc = (s) => String(s).replace(/\|/g, '\\|');
const count = (s) => rows.filter((r) => r.status === s).length;
const report = [
  `## Live moderation surface check: ${baseUrl}${selfTestFail ? ' (SELF-TEST: impossible marker on purpose)' : ''}`,
  '',
  `PASS ${count('PASS')}, FAIL ${count('FAIL')}, UNREACHABLE ${count('UNREACHABLE')}`,
  '',
  'Read-only, signed out: no sign-in, no form submitted, no report sent, no data written. This shows what the shipped client contains and the public pages say. It does not show that report, block or the username filter work end to end: those are the owner rows marked UNREACHABLE (`docs/moderation-live-check.md`).',
  '',
  '| area | check | result | note |',
  '|---|---|---|---|',
  ...rows.map((r) => `| ${esc(r.area)} | ${esc(r.check)} | ${r.status} | ${esc(r.note)} |`),
  '',
].join('\n');
console.log(report);
if (summaryFile) fs.appendFileSync(summaryFile, report + '\n');
process.exit(count('FAIL') > 0 ? 1 : 0);
