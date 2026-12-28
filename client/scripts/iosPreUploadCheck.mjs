#!/usr/bin/env node
/**
 * Offline, read-only pre-upload check for the first (and every) TestFlight build.
 *
 *   node scripts/iosPreUploadCheck.mjs        (from client/, or: npm run check:ios-preupload --prefix client)
 *
 * It reads files in the repo and the env Vite resolves for `--mode ios` (loadEnv: .env, .env.local, .env.ios, .env.ios.local, plus any
 * VITE_* in the process environment; the owner's git-ignored client/.env.ios is the usual source) and prints PASS / FAIL / WARN lines. It
 * never prints a value from the env file (names only), makes no network call, needs no Apple account and writes
 * nothing. A green run does not mean Apple will accept the upload: Validate App in Xcode Organizer is the real check
 * (docs/ops/testflight-first-build.md).
 *
 * Checks: version/build consistency in the Xcode project, Info.plist keys, privacy manifest, no dev/localhost/ATS
 * escape hatches in the iOS config, bundle id consistency, env-file variable names, and that legalReleaseGuard and
 * iosReleaseGuard would accept the env file.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { LEGAL_CONFIG } from '../src/legal/legalConfig.mjs';
import { validateIosReleaseEnv } from './iosReleaseGuard.mjs';
import { defaultSampleRate, privacyTextSampleRate, validateReleaseLegalConfig, validateRumSampleRate } from './legalReleaseGuard.mjs';

export const EXPECTED_BUNDLE_ID = 'com.playracehorse.dominoes';

/** Names the iOS build needs, in the order docs/ops/testflight-first-build.md section 5a lists them. */
export const REQUIRED_ENV_NAMES = [
  ...Object.keys(LEGAL_CONFIG).map((key) => `VITE_LEGAL_${key}`),
  'VITE_SERVER_URL',
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'VITE_POSTHOG_KEY',
  'VITE_SENTRY_DSN',
  'VITE_ENABLE_TOURNAMENTS',
];

const result = (id, status, detail) => ({ id, status, detail });
const pass = (id, detail) => result(id, 'PASS', detail);
const fail = (id, detail) => result(id, 'FAIL', detail);
const warn = (id, detail) => result(id, 'WARN', detail);

/** Splits the pbxproj into its XCBuildConfiguration blocks. */
export function buildConfigurations(pbxproj) {
  const blocks = [];
  const re = /\t\t(\w+) \/\* (.+?) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;([\s\S]*?)\n\t\t\};/g;
  for (const m of pbxproj.matchAll(re)) {
    const body = m[3];
    const settings = (body.match(/buildSettings = \{([\s\S]*?)\n\t\t\t\};/) ?? [])[1] ?? '';
    blocks.push({
      name: (body.match(/\n\t\t\tname = (\w+);/) ?? [])[1] ?? m[2],
      hasBaseConfig: /baseConfigurationReference/.test(body),
      settings,
    });
  }
  return blocks;
}

const settingValues = (blocks, key) =>
  blocks.flatMap((block) => [...block.settings.matchAll(new RegExp(`\\b${key} = ("[^"]*"|[^;\\n]+);`, 'g'))].map((m) => m[1].trim().replace(/^"|"$/g, '')));

export function plistString(plist, key) {
  const m = plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`));
  return m ? m[1] : null;
}

export function checkVersioning(pbxproj) {
  const blocks = buildConfigurations(pbxproj);
  const out = [];
  const marketing = [...new Set(settingValues(blocks, 'MARKETING_VERSION'))];
  const builds = [...new Set(settingValues(blocks, 'CURRENT_PROJECT_VERSION'))];
  if (marketing.length !== 1) out.push(fail('version', `MARKETING_VERSION must be one value in every configuration (found ${marketing.length}: ${marketing.join(', ') || 'none'})`));
  else if (!/^\d+(\.\d+){1,2}$/.test(marketing[0])) out.push(fail('version', `MARKETING_VERSION "${marketing[0]}" is not like 1.0 or 1.0.1`));
  else out.push(pass('version', `MARKETING_VERSION ${marketing[0]} in every configuration`));
  if (builds.length !== 1) out.push(fail('build', `CURRENT_PROJECT_VERSION must be one value in every configuration (found ${builds.length}: ${builds.join(', ') || 'none'})`));
  else if (!/^[1-9]\d*$/.test(builds[0])) out.push(fail('build', `CURRENT_PROJECT_VERSION "${builds[0]}" is not a positive whole number`));
  else out.push(pass('build', `CURRENT_PROJECT_VERSION ${builds[0]} in every configuration (must be higher than every earlier upload of this version)`));
  return out;
}

export function checkBundleId(pbxproj, capacitorConfigSource) {
  const ids = [...new Set(settingValues(buildConfigurations(pbxproj), 'PRODUCT_BUNDLE_IDENTIFIER'))];
  const capId = (capacitorConfigSource.match(/appId:\s*'([^']+)'/) ?? [])[1];
  const problems = [];
  if (ids.length !== 1 || ids[0] !== EXPECTED_BUNDLE_ID) problems.push(`Xcode bundle id(s): ${ids.join(', ') || 'none'}`);
  if (capId !== EXPECTED_BUNDLE_ID) problems.push(`capacitor.config.ts appId: ${capId ?? 'not found'}`);
  return problems.length ? [fail('bundle-id', `expected ${EXPECTED_BUNDLE_ID} in both places; ${problems.join('; ')}`)] : [pass('bundle-id', `${EXPECTED_BUNDLE_ID} in Xcode and capacitor.config.ts`)];
}

export function checkInfoPlist(plist) {
  const out = [];
  const expectString = (key, expected) => {
    const value = plistString(plist, key);
    out.push(value === expected ? pass(`plist:${key}`, expected) : fail(`plist:${key}`, `expected ${expected}, found ${value ?? 'missing'}`));
  };
  expectString('CFBundleShortVersionString', '$(MARKETING_VERSION)');
  expectString('CFBundleVersion', '$(CURRENT_PROJECT_VERSION)');
  expectString('CFBundleIdentifier', '$(PRODUCT_BUNDLE_IDENTIFIER)');
  expectString('UILaunchStoryboardName', 'LaunchScreen');
  const display = plistString(plist, 'CFBundleDisplayName');
  out.push(display && display.trim() ? pass('plist:CFBundleDisplayName', 'set') : fail('plist:CFBundleDisplayName', 'missing or empty'));
  out.push(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/.test(plist)
    ? pass('plist:ITSAppUsesNonExemptEncryption', 'false (HTTPS only, no custom cryptography)')
    : fail('plist:ITSAppUsesNonExemptEncryption', 'must be present and false, or App Store Connect asks the export-compliance question per build'));
  out.push(/UIInterfaceOrientationPortrait/.test(plist) ? fail('plist:orientation', 'the app is landscape-only; a portrait entry is present') : pass('plist:orientation', 'landscape only'));
  // The app requests no permission, so no usage string is required. Any that is present must not be empty (Apple rejects blank ones).
  const usage = [...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>([^<]*)<\/string>/g)];
  const blank = usage.filter((m) => !m[2].trim()).map((m) => m[1]);
  if (blank.length) out.push(fail('plist:usage-strings', `empty usage string(s): ${blank.join(', ')}`));
  else if (usage.length === 0) out.push(pass('plist:usage-strings', 'none declared, none needed: the app requests no permission (confirm against the Xcode Privacy Report)'));
  else out.push(warn('plist:usage-strings', `declared: ${usage.map((m) => m[1]).join(', ')}; the app is documented as requesting no permission, so check each is really used`));
  if (/NSAllowsArbitraryLoads|NSExceptionDomains|NSAppTransportSecurity/.test(plist)) out.push(fail('plist:ats', 'App Transport Security exceptions present; the app talks HTTPS only'));
  else out.push(pass('plist:ats', 'no App Transport Security exceptions'));
  return out;
}

export function checkPrivacyManifest(manifest, pbxproj) {
  const out = [];
  if (manifest === null) return [fail('privacy-manifest', 'client/ios/App/App/PrivacyInfo.xcprivacy is missing')];
  out.push(pbxproj.includes('PrivacyInfo.xcprivacy in Resources') ? pass('privacy-manifest:in-target', 'PrivacyInfo.xcprivacy is in the App target Resources') : fail('privacy-manifest:in-target', 'PrivacyInfo.xcprivacy is not in the App target Resources build phase'));
  out.push(/<key>NSPrivacyTracking<\/key>\s*<false\/>/.test(manifest) ? pass('privacy-manifest:tracking', 'NSPrivacyTracking false') : fail('privacy-manifest:tracking', 'NSPrivacyTracking must be present and false'));
  out.push(/NSPrivacyAccessedAPICategoryUserDefaults/.test(manifest) && /CA92\.1/.test(manifest)
    ? pass('privacy-manifest:required-reason', 'UserDefaults / CA92.1 declared (Capacitor Preferences)')
    : fail('privacy-manifest:required-reason', 'UserDefaults / CA92.1 required-reason declaration missing'));
  out.push(/NSPrivacyCollectedDataType\b/.test(manifest) ? pass('privacy-manifest:collected', 'collected data types declared (must match the App Privacy answers by hand)') : fail('privacy-manifest:collected', 'no collected data types declared'));
  return out;
}

export function checkNoDevConfig(pbxproj, capacitorConfigSource, files) {
  const out = [];
  const releaseWithBase = buildConfigurations(pbxproj).filter((b) => b.name === 'Release' && b.hasBaseConfig);
  out.push(releaseWithBase.length ? fail('release-config', 'a Release configuration inherits debug.xcconfig (CAPACITOR_DEBUG = true)') : pass('release-config', 'no Release configuration inherits debug.xcconfig'));
  const serverBlock = /\bserver\s*:\s*\{[\s\S]*?\}/.exec(capacitorConfigSource);
  // `url: ...`, quoted `'url': ...` and the shorthand `{ url }` all set the live-reload target.
  out.push(serverBlock && /(?:^|[{,\s])['"]?url['"]?\s*(?::|,|\})/.test(serverBlock[0]) ? fail('capacitor-server-url', 'capacitor.config.ts sets server.url (live-reload target); a store build must load the bundled web assets') : pass('capacitor-server-url', 'no server.url in capacitor.config.ts'));
  out.push(serverBlock && /['"]?cleartext['"]?\s*:\s*true/.test(serverBlock[0]) ? fail('capacitor-cleartext', 'capacitor.config.ts allows cleartext (http) traffic; the app talks HTTPS only') : pass('capacitor-cleartext', 'no cleartext setting in capacitor.config.ts'));
  out.push(/loggingBehavior:\s*'none'/.test(capacitorConfigSource) ? pass('capacitor-logging', "loggingBehavior 'none' (the bridge would otherwise log the stored session)") : fail('capacitor-logging', "loggingBehavior must be 'none'"));
  const local = /(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.\d+\.\d+\.\d+)/i;
  const hits = Object.entries(files).filter(([, text]) => text !== null && local.test(text)).map(([name]) => name);
  out.push(hits.length ? fail('no-local-urls', `localhost or LAN URL in: ${hits.join(', ')}`) : pass('no-local-urls', 'no localhost or LAN URL in the Xcode project, Info.plist, privacy manifest or capacitor.config.ts'));
  return out;
}

/** `env` is the resolved VITE_* set (Vite's loadEnv for mode ios). Only names are ever reported. */
export function checkEnv(env, envFileExists, rumSources) {
  const out = [];
  if (!envFileExists) out.push(warn('env-file', 'client/.env.ios not found; the checks below read only what Vite would resolve from other .env files and the process environment'));
  const missing = REQUIRED_ENV_NAMES.filter((name) => !(typeof env[name] === 'string' && env[name].trim()));
  out.push(missing.length ? fail('env-names', `not set (names only): ${missing.join(', ')}`) : pass('env-names', `all ${REQUIRED_ENV_NAMES.length} required names are set`));

  const legalConfig = Object.fromEntries(Object.keys(LEGAL_CONFIG).map((key) => [key, env[`VITE_LEGAL_${key}`] ?? `OWNER_PLACEHOLDER_${key}`]));
  const legalErrors = validateReleaseLegalConfig(legalConfig);
  // The real legalReleaseGuard CLI also checks the speed-measurement sample rate against the privacy text; do the same (never echo the value).
  if (rumSources) {
    legalErrors.push(...validateRumSampleRate({ raw: env.VITE_RUM_SAMPLE_RATE, defaultRate: defaultSampleRate(rumSources.rumConfig), textRate: privacyTextSampleRate(rumSources.legalContent) })
      .map((e) => (e.startsWith('VITE_RUM_SAMPLE_RATE') ? 'VITE_RUM_SAMPLE_RATE is invalid or does not match the privacy text (value not shown)' : e)));
  } else out.push(warn('rum-sample-rate', 'rumConfig.ts or legalContent.mjs not readable; sample-rate check skipped'));
  out.push(legalErrors.length ? fail('legal-release-guard', `legalReleaseGuard would refuse: ${legalErrors.join('; ')}`) : pass('legal-release-guard', 'legalReleaseGuard would pass (legal values and speed-measurement sample rate)'));

  const problems = validateIosReleaseEnv(env);
  const names = [...new Set(problems.map((p) => (p.match(/VITE_[A-Z0-9_]+/) ?? ['(see the guard)'])[0]))];
  out.push(problems.length
    ? fail('ios-release-guard', `iosReleaseGuard would refuse; names involved: ${names.join(', ')}. Values are not shown: run \`npm run build:ios\` for the detail`)
    : pass('ios-release-guard', 'iosReleaseGuard env step would pass'));
  const extra = ['VITE_ENABLE_REVIEW', 'VITE_ENABLE_GUEST_PLAY', 'VITE_ENABLE_QUICKMATCH_FRITZ_OFFER'].filter((n) => (env[n] ?? '').trim() === 'true');
  if (extra.length) out.push(warn('launch-flags', `on in this build (names only): ${extra.join(', ')}; the 1.0 plan leaves them false`));
  return out;
}

export function runPreUploadChecks({ files, env, envFileExists }) {
  const { pbxproj, plist, manifest, capacitorConfig, rumConfig, legalContent } = files;
  return [
    ...checkVersioning(pbxproj),
    ...checkBundleId(pbxproj, capacitorConfig),
    ...checkInfoPlist(plist),
    ...checkPrivacyManifest(manifest, pbxproj),
    ...checkNoDevConfig(pbxproj, capacitorConfig, { 'project.pbxproj': pbxproj, 'Info.plist': plist, 'PrivacyInfo.xcprivacy': manifest, 'capacitor.config.ts': capacitorConfig }),
    ...checkEnv(env, envFileExists, rumConfig && legalContent ? { rumConfig, legalContent } : undefined),
  ];
}

function main() {
  const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (rel) => (existsSync(path.join(clientRoot, rel)) ? readFileSync(path.join(clientRoot, rel), 'utf8') : null);
  const pbxproj = read('ios/App/App.xcodeproj/project.pbxproj');
  const plist = read('ios/App/App/Info.plist');
  const capacitorConfig = read('capacitor.config.ts');
  if (pbxproj === null || plist === null || capacitorConfig === null) {
    console.error('Cannot find the iOS project files; run this from the repository checkout.');
    process.exitCode = 2;
    return;
  }
  const env = { ...loadEnv('ios', clientRoot, 'VITE_'), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('VITE_'))) };
  const results = runPreUploadChecks({ files: { pbxproj, plist, capacitorConfig, manifest: read('ios/App/App/PrivacyInfo.xcprivacy'), rumConfig: read('src/rum/rumConfig.ts'), legalContent: read('src/legal/legalContent.mjs') }, env, envFileExists: existsSync(path.join(clientRoot, '.env.ios')) });
  for (const r of results) console.log(`${r.status.padEnd(4)}  ${r.id}: ${r.detail}`);
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n${failed ? `${failed} check(s) FAILED. Fix them before archiving.` : 'All offline checks passed.'} Not covered: Xcode signing, Validate App, App Store Connect.`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
