/**
 * The iOS privacy manifest declares exactly what the privacy policy and the App Store privacy answers say
 * (docs/ops/app-store-candidate/app-privacy-answers.md). This pins the declared data types, so changing one is a visible decision that has to move the
 * three together, and pins that the manifest never claims tracking.
 *
 * No location data type is declared, and the tripwire below fails if location-capable code or a permission key appears while that is so. Declaring
 * location again (or adding such code) means editing this test, the manifest, the App Store answers and the policy together. The dashboard settings that
 * stop PostHog and Sentry deriving location from the IP address are in docs/ops/app-store-candidate/m1-posthog-sentry-settings.md.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const xml = readFileSync(join(here, '..', 'ios', 'App', 'App', 'PrivacyInfo.xcprivacy'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');

type Declared = { type: string; linked: boolean; tracking: boolean; purposes: string[] };

function declaredTypes(): Declared[] {
  const section = xml.split('<key>NSPrivacyCollectedDataTypes</key>')[1] ?? '';
  const blocks = section.split('<key>NSPrivacyCollectedDataType</key>').slice(1);
  return blocks.map((block) => {
    const text = (re: RegExp) => re.exec(block)?.[1] ?? '';
    const bool = (key: string) => new RegExp(`<key>${key}</key>\\s*<(true|false)/>`).exec(block)?.[1] === 'true';
    const purposes = [...block.matchAll(/<string>NSPrivacyCollectedDataTypePurpose([A-Za-z]+)<\/string>/g)].map((m) => m[1]);
    return {
      type: text(/<string>NSPrivacyCollectedDataType([A-Za-z]+)<\/string>/),
      linked: bool('NSPrivacyCollectedDataTypeLinked'),
      tracking: bool('NSPrivacyCollectedDataTypeTracking'),
      purposes,
    };
  });
}

describe('iOS privacy manifest', () => {
  it('does not track and lists no tracking domains', () => {
    expect(/<key>NSPrivacyTracking<\/key>\s*<false\/>/.test(xml)).toBe(true);
    expect(/<key>NSPrivacyTrackingDomains<\/key>\s*<array\/>/.test(xml)).toBe(true);
  });

  it('declares exactly these data types, each linked to the user and not used for tracking', () => {
    const declared = declaredTypes();
    expect(declared.map((d) => [d.type, d.purposes.join('+')])).toEqual([
      ['EmailAddress', 'AppFunctionality'],
      ['UserID', 'AppFunctionality+Analytics'],
      ['GameplayContent', 'AppFunctionality'],
      ['OtherUserContent', 'AppFunctionality'],
      ['ProductInteraction', 'Analytics'],
      ['CrashData', 'AppFunctionality'],
      ['PerformanceData', 'AppFunctionality'],
      ['OtherDiagnosticData', 'AppFunctionality'],
    ]);
    for (const d of declared) {
      expect(d.linked, `${d.type} linked`).toBe(true);
      expect(d.tracking, `${d.type} tracking`).toBe(false);
    }
  });

  it('declares the UserDefaults required-reason API with CA92.1', () => {
    expect(xml).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
    expect(xml).toContain('<string>CA92.1</string>');
  });
});

// Limits of this tripwire: it is a text scan, not proof. It reads client/src (non-test .ts/.tsx/.js/.mjs), package.json deps, Info.plist and every .swift
// under client/ios and packages/capacitor-keychain-storage. It does not scan server/ (the server sends `Permissions-Policy: geolocation=()`, which is not
// location use and is not matched), node_modules plugins' native code, or the PostHog/Sentry project settings, which are owner dashboard steps.
describe('location tripwire', () => {
  const clientRoot = join(here, '..');
  const declaresLocation = declaredTypes().some((d) => /Location/.test(d.type));

  function filesUnder(dir: string, re: RegExp, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.build' || name === 'Pods') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) filesUnder(full, re, out);
      else if (re.test(name)) out.push(full);
    }
    return out;
  }

  function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) sourceFiles(full, out);
      else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.(test|spec|behaviorTests)\./.test(name)) out.push(full);
    }
    return out;
  }

  it('declares no location type', () => {
    expect(declaresLocation).toBe(false);
  });

  it('has no location plugin, usage-description key or geolocation call while none is declared', () => {
    const pkg = JSON.parse(readFileSync(join(clientRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /geolocation|background-geolocation|location/i.test(d))).toEqual([]);

    const plist = readFileSync(join(clientRoot, 'ios', 'App', 'App', 'Info.plist'), 'utf8');
    expect(plist).not.toMatch(/NSLocation[A-Za-z]*UsageDescription/);

    const swiftFiles = [join(clientRoot, 'ios'), join(clientRoot, '..', 'packages', 'capacitor-keychain-storage')].flatMap((d) => filesUnder(d, /\.swift$/));
    expect(swiftFiles.length).toBeGreaterThan(0);
    for (const f of swiftFiles) expect(readFileSync(f, 'utf8'), f).not.toMatch(/CoreLocation|CLLocationManager/);

    const offenders = sourceFiles(join(clientRoot, 'src')).filter((f) =>
      /navigator\.geolocation|getCurrentPosition|watchPosition|@capacitor\/geolocation/.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
