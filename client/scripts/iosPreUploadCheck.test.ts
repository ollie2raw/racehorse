// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_SERVER_URL, PRODUCTION_SUPABASE_REF, PRODUCTION_SUPABASE_URL } from './iosReleaseGuard.mjs';
import { REQUIRED_ENV_NAMES, buildConfigurations, checkEnv, runPreUploadChecks } from './iosPreUploadCheck.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'); // variable, not a literal: Vite rewrites literal new URL(...) as an asset
const real = {
  pbxproj: read('../ios/App/App.xcodeproj/project.pbxproj'),
  plist: read('../ios/App/App/Info.plist'),
  manifest: read('../ios/App/App/PrivacyInfo.xcprivacy'),
  capacitorConfig: read('../capacitor.config.ts'),
  rumConfig: read('../src/rum/rumConfig.ts'),
  legalContent: read('../src/legal/legalContent.mjs'),
};

const jwt = (payload: Record<string, unknown>) => {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'HS256' })}.${enc(payload)}.c2lnbmF0dXJlLXBsYWNlaG9sZGVy`;
};
// Fake values only: nothing here is a real address, key or project.
const goodEnv: Record<string, string> = {
  VITE_LEGAL_LEGAL_ENTITY_NAME: 'Example Entity',
  VITE_LEGAL_SUPPORT_EMAIL: 'support@example.invalid',
  VITE_LEGAL_MINIMUM_AGE: '13',
  VITE_LEGAL_POLICY_EFFECTIVE_DATE: '2030-01-01',
  VITE_LEGAL_POSTHOG_LOCATION: 'discarded',
  VITE_SERVER_URL: PRODUCTION_SERVER_URL,
  VITE_SUPABASE_URL: PRODUCTION_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: jwt({ ref: PRODUCTION_SUPABASE_REF, role: 'anon' }),
  VITE_POSTHOG_KEY: 'phc_abcdefghijklmnopqrstuvwxyz0123',
  VITE_SENTRY_DSN: 'https://abc123@o1.ingest.us.sentry.io/1234567',
  VITE_ENABLE_TOURNAMENTS: 'false',
};

const run = (overrides: Partial<typeof real> = {}, env = goodEnv) => runPreUploadChecks({ files: { ...real, ...overrides }, env, envFileExists: true });
const failures = (results: ReturnType<typeof run>) => results.filter((r: { status: string }) => r.status === 'FAIL').map((r: { id: string }) => r.id);

describe('iosPreUploadCheck on the committed iOS project', () => {
  it('has no FAIL for the committed project files when the env is good', () => {
    expect(failures(run())).toEqual([]);
  });

  it('lists every legal name the legal guard reads, plus the iOS guard names', () => {
    expect(REQUIRED_ENV_NAMES).toEqual(expect.arrayContaining(['VITE_LEGAL_SUPPORT_EMAIL', 'VITE_LEGAL_POSTHOG_LOCATION', 'VITE_SERVER_URL', 'VITE_SENTRY_DSN']));
  });

  it('finds the Debug and Release configurations and only Debug inherits debug.xcconfig', () => {
    const blocks = buildConfigurations(real.pbxproj);
    expect(blocks.filter((b: { name: string }) => b.name === 'Release').every((b: { hasBaseConfig: boolean }) => !b.hasBaseConfig)).toBe(true);
    expect(blocks.some((b: { name: string; hasBaseConfig: boolean }) => b.name === 'Debug' && b.hasBaseConfig)).toBe(true);
  });
});

describe('iosPreUploadCheck rejects', () => {
  it('a build number that differs between configurations', () => {
    const pbx = real.pbxproj.replace('CURRENT_PROJECT_VERSION = 1;', 'CURRENT_PROJECT_VERSION = 2;');
    expect(failures(run({ pbxproj: pbx }))).toContain('build');
  });

  it('a non-numeric build and a malformed version', () => {
    expect(failures(run({ pbxproj: real.pbxproj.replaceAll('CURRENT_PROJECT_VERSION = 1;', 'CURRENT_PROJECT_VERSION = 1.5;') }))).toContain('build');
    expect(failures(run({ pbxproj: real.pbxproj.replaceAll('MARKETING_VERSION = 1.0;', 'MARKETING_VERSION = one;') }))).toContain('version');
  });

  it('a bundle id that differs from capacitor.config.ts', () => {
    expect(failures(run({ capacitorConfig: real.capacitorConfig.replace('com.playracehorse.dominoes', 'com.example.other') }))).toContain('bundle-id');
  });

  it('a missing export-compliance key, an empty usage string and an ATS exception', () => {
    expect(failures(run({ plist: real.plist.replace(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/, '') }))).toContain('plist:ITSAppUsesNonExemptEncryption');
    const withBlank = real.plist.replace('</dict>\n</plist>', '\t<key>NSCameraUsageDescription</key>\n\t<string> </string>\n</dict>\n</plist>');
    expect(failures(run({ plist: withBlank }))).toContain('plist:usage-strings');
    const withAts = real.plist.replace('</dict>\n</plist>', '\t<key>NSAppTransportSecurity</key>\n\t<dict><key>NSAllowsArbitraryLoads</key><true/></dict>\n</dict>\n</plist>');
    expect(failures(run({ plist: withAts }))).toContain('plist:ats');
  });

  it('a missing privacy manifest, or one not in the target', () => {
    expect(failures(run({ manifest: null as unknown as string }))).toContain('privacy-manifest');
    expect(failures(run({ pbxproj: real.pbxproj.replaceAll('PrivacyInfo.xcprivacy in Resources', 'x in Resources') }))).toContain('privacy-manifest:in-target');
  });

  it('a Release configuration that inherits debug.xcconfig, a server.url and a localhost URL', () => {
    const release = real.pbxproj.replace(/(\t\t504EC3181FED79650016851F \/\* Release \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;)/, '$1\n\t\t\tbaseConfigurationReference = 958DCC722DB07C7200EA8C5F /* debug.xcconfig */;');
    expect(failures(run({ pbxproj: release }))).toContain('release-config');
    expect(failures(run({ capacitorConfig: real.capacitorConfig.replace('loggingBehavior', "server: { url: 'https://x.example' },\n  loggingBehavior") }))).toContain('capacitor-server-url');
    expect(failures(run({ capacitorConfig: real.capacitorConfig.replace('loggingBehavior', 'server: { url },\n  loggingBehavior') }))).toContain('capacitor-server-url');
    expect(failures(run({ capacitorConfig: real.capacitorConfig.replace('loggingBehavior', "server: { 'url': 'https://x.example' },\n  loggingBehavior") }))).toContain('capacitor-server-url');
    expect(failures(run({ capacitorConfig: real.capacitorConfig.replace('loggingBehavior', 'server: { cleartext: true },\n  loggingBehavior') }))).toContain('capacitor-cleartext');
    expect(failures(run({ capacitorConfig: `${real.capacitorConfig}\n// http://localhost:5173\n` }))).toContain('no-local-urls');
  });
});

describe('iosPreUploadCheck env checks (names only)', () => {
  it('fails a missing name and reports the name, never a value', () => {
    const { VITE_LEGAL_SUPPORT_EMAIL: _omit, ...rest } = goodEnv;
    const results = checkEnv(rest, true);
    const names = results.find((r: { id: string }) => r.id === 'env-names');
    expect(names?.status).toBe('FAIL');
    expect(names?.detail).toContain('VITE_LEGAL_SUPPORT_EMAIL');
  });

  it('fails when legalReleaseGuard would fail (placeholder entity name)', () => {
    const results = checkEnv({ ...goodEnv, VITE_LEGAL_LEGAL_ENTITY_NAME: 'OWNER_PLACEHOLDER_LEGAL_ENTITY_NAME' }, true);
    expect(results.find((r: { id: string }) => r.id === 'legal-release-guard')?.status).toBe('FAIL');
  });

  it('fails a localhost server URL without echoing it', () => {
    const results = checkEnv({ ...goodEnv, VITE_SERVER_URL: 'http://localhost:3001' }, true);
    const guard = results.find((r: { id: string }) => r.id === 'ios-release-guard');
    expect(guard?.status).toBe('FAIL');
    expect(guard?.detail).toContain('VITE_SERVER_URL');
    expect(guard?.detail).not.toContain('localhost');
  });

  it('never prints any env value in any result', () => {
    const secretish = { ...goodEnv, VITE_SUPABASE_ANON_KEY: jwt({ ref: 'other', role: 'service_role' }) };
    const text = JSON.stringify(checkEnv(secretish, true));
    expect(text).not.toContain(secretish.VITE_SUPABASE_ANON_KEY);
    expect(text).not.toContain('support@example.invalid');
  });

  it('fails a sample rate that does not match the privacy text, without echoing it', () => {
    const results = run({}, { ...goodEnv, VITE_RUM_SAMPLE_RATE: '0.987654' });
    const legal = results.find((r: { id: string }) => r.id === 'legal-release-guard');
    expect(legal?.status).toBe('FAIL');
    expect(legal?.detail).toContain('VITE_RUM_SAMPLE_RATE');
    expect(legal?.detail).not.toContain('0.987654');
    expect(failures(run({}, { ...goodEnv, VITE_RUM_SAMPLE_RATE: '0' }))).toEqual([]);
  });

  it('does not echo legal values when the legal guard fails', () => {
    const bad = { ...goodEnv, VITE_LEGAL_SUPPORT_EMAIL: 'not-an-email-zzz', VITE_LEGAL_POSTHOG_LOCATION: 'somewhere-odd', VITE_LEGAL_MINIMUM_AGE: '9999x' };
    const text = JSON.stringify(run({}, bad));
    for (const v of ['not-an-email-zzz', 'somewhere-odd', '9999x']) expect(text).not.toContain(v);
    expect(run({}, bad).find((r: { id: string }) => r.id === 'legal-release-guard')?.status).toBe('FAIL');
  });

  it('warns, not fails, when the env file is absent', () => {
    expect(checkEnv(goodEnv, false).find((r: { id: string }) => r.id === 'env-file')?.status).toBe('WARN');
  });
});
