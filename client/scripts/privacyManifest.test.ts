/**
 * The iOS privacy manifest declares exactly what the privacy policy and the App Store privacy answers say
 * (docs/ops/app-store-candidate/app-privacy-answers.md). This pins the declared data types, so changing one is a visible decision that has to move the
 * three together, and pins that the manifest never claims tracking.
 *
 * Coarse Location is declared today and is pinned as declared: whether it is dropped is the owner's decision, to be made only after the PostHog and Sentry
 * settings in docs/ops/app-store-candidate/m1-posthog-sentry-settings.md are checked. Dropping it means editing this test in the same change.
 */
import { readFileSync } from 'node:fs';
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
      ['CoarseLocation', 'Analytics'],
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
