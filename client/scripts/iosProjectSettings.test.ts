/**
 * Store-relevant iOS project settings. Guards against Capacitor template values
 * creeping back (e.g. `armv7` in UIRequiredDeviceCapabilities — the binary is
 * arm64-only and the deployment target is iOS 16.4) and against accidental
 * changes to the App Store candidate configuration.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodePng, readPngInfo } from './generateBrandAssets.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const readBytes = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url))); // variable, not a literal: Vite rewrites literal new URL(...) as an asset
const plist = read('../ios/App/App/Info.plist');
const pbxproj = read('../ios/App/App.xcodeproj/project.pbxproj');

function plistArray(key: string): string[] {
  const m = plist.match(new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`));
  return m ? [...m[1].matchAll(/<string>([^<]*)<\/string>/g)].map((x) => x[1]) : [];
}

describe('iOS project settings for the App Store candidate', () => {
  it('requires arm64, never the obsolete armv7 template value', () => {
    expect(plistArray('UIRequiredDeviceCapabilities')).toEqual(['arm64']);
  });

  it('is iPhone-only, iOS 16.4+, landscape-only', () => {
    const families = [...pbxproj.matchAll(/TARGETED_DEVICE_FAMILY = ([^;]+);/g)].map((m) => m[1].trim());
    expect(families.length).toBeGreaterThan(0);
    expect(new Set(families)).toEqual(new Set(['1']));
    const targets = [...pbxproj.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([^;]+);/g)].map((m) => m[1].trim());
    expect(new Set(targets)).toEqual(new Set(['16.4']));
    expect(plistArray('UISupportedInterfaceOrientations').sort()).toEqual([
      'UIInterfaceOrientationLandscapeLeft',
      'UIInterfaceOrientationLandscapeRight',
    ]);
  });

  it('declares exempt encryption and bundles the privacy manifest', () => {
    expect(plist).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
    expect(pbxproj).toContain('PrivacyInfo.xcprivacy in Resources');
  });
});

describe('App Store submission assets and native security wiring', () => {
  // The icon is a single universal 1024x1024 slot; Xcode derives every other size from it. The owner replaces this one file.
  // App Store Connect rejects an icon with transparency, so a wrong replacement must fail here, not at upload.
  const icon = readBytes('../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');

  it('the app icon is a 1024x1024 PNG with no alpha channel and no transparency chunk', () => {
    expect(icon.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(icon.readUInt32BE(16)).toBe(1024);
    expect(icon.readUInt32BE(20)).toBe(1024);
    const colorType = icon[25];
    expect([4, 6], 'colour type has an alpha channel').not.toContain(colorType);
    expect(icon.includes(Buffer.from('tRNS')), 'tRNS chunk makes pixels transparent').toBe(false);
  });

  // Catalog entry -> expected pixel size: "<pt>x<pt>" times "@<n>x" scale (default 1x).
  const catalogDir = '../ios/App/App/Assets.xcassets/AppIcon.appiconset';
  const catalog = JSON.parse(read(`${catalogDir}/Contents.json`)) as { images: { filename?: string; size: string; scale?: string }[] };

  it('every AppIcon catalog entry has its file, at exactly the pixel size the entry declares, opaque', () => {
    expect(catalog.images.length).toBeGreaterThan(0);
    for (const entry of catalog.images) {
      expect(entry.filename, `catalog entry ${entry.size} names a file`).toBeTruthy();
      const info = readPngInfo(readBytes(`${catalogDir}/${entry.filename}`));
      const points = Number(entry.size.split('x')[0]);
      const scale = Number((entry.scale ?? '1x').replace('x', ''));
      expect([info.width, info.height], `${entry.filename} pixel size`).toEqual([points * scale, points * scale]);
      expect(info.hasAlpha, `${entry.filename} has alpha`).toBe(false);
    }
  });

  it('the app icon is the Racehorse R mark, not the stock Capacitor placeholder', () => {
    // sha256 of the stock Capacitor AppIcon-512@2x.png this repo shipped until the R icon replaced it.
    const STOCK_CAPACITOR_PLACEHOLDER_SHA256 = '29e4777e319de3ee5a52c3a8004ec19d0568414004257e36d7c94a077d71c93b';
    expect(createHash('sha256').update(icon).digest('hex')).not.toBe(STOCK_CAPACITOR_PLACEHOLDER_SHA256);
    const { width, height, rgba } = decodePng(icon);
    const px = (x: number, y: number) => [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
    // Flat full-bleed brand background (--bg-obsidian #04070c from tokens.css) at all four corners and the edge midpoints: no baked-in rounding, no gradient.
    for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1], [width / 2, 2], [2, height / 2]]) {
      expect(px(x, y), `background at ${x},${y}`).toEqual([0x04, 0x07, 0x0c]);
    }
    // The mark: ivory pixels exist, and the centre band is not all background.
    let ivory = 0;
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i] > 200 && rgba[i + 1] > 190 && rgba[i + 2] > 170) ivory++;
    expect(ivory, 'ivory mark pixels').toBeGreaterThan(width * height * 0.08);
    // Mark stays inside the central ~80% (maskable-safe): the outer 10% border is pure background.
    const m = Math.floor(width * 0.1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x >= m && x < width - m && y >= m && y < height - m) continue;
        const i = (y * width + x) * 4;
        if (rgba[i] !== 0x04 || rgba[i + 1] !== 0x07 || rgba[i + 2] !== 0x0c) throw new Error(`mark pixel in the outer 10% at ${x},${y}`);
      }
    }
  });

  it('the AppIcon catalog is the single universal 1024 slot the owner icon drops into', () => {
    const contents = JSON.parse(read('../ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json'));
    expect(contents.images).toHaveLength(1);
    expect(contents.images[0]).toMatchObject({ idiom: 'universal', platform: 'ios', size: '1024x1024', filename: 'AppIcon-512@2x.png' });
  });

  it('the auth session is Keychain-backed: the native package links the Keychain plugin', () => {
    expect(read('../ios/App/CapApp-SPM/Package.swift')).toContain('capacitor-keychain-storage');
    expect(read('../../packages/capacitor-keychain-storage/ios/Sources/KeychainStoragePlugin/KeychainStoragePlugin.swift')).toContain(
      'kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly',
    );
  });

  it('the home-screen label is the short "Racehorse" (the product name "Racehorse Dominoes" truncated as "RacehorseDomi…"); the bundle ID is untouched', () => {
    expect(plist).toMatch(/<key>CFBundleDisplayName<\/key>\s*<string>Racehorse<\/string>/);
    expect(pbxproj).toContain('PRODUCT_BUNDLE_IDENTIFIER = com.playracehorse.dominoes;');
  });
});

describe('Release build hygiene (what a TestFlight build must not carry)', () => {
  // The four XCBuildConfiguration blocks: project and target, Debug and Release.
  const blocks = [...pbxproj.matchAll(/\/\* (Debug|Release) \*\/ = \{\s*isa = XCBuildConfiguration;([\s\S]*?)\n\t\t\};/g)].map((m) => ({ name: m[1], body: m[2] }));
  const release = blocks.filter((b) => b.name === 'Release');
  const debug = blocks.filter((b) => b.name === 'Debug');

  it('finds both configurations at project and target level (the checks below cannot pass vacuously)', () => {
    expect(release).toHaveLength(2);
    expect(debug).toHaveLength(2);
  });

  it('only Debug picks up debug.xcconfig (CAPACITOR_DEBUG = true); Release has no Capacitor debug flag or DEBUG compile condition', () => {
    expect(read('../ios/debug.xcconfig')).toMatch(/CAPACITOR_DEBUG\s*=\s*true/);
    expect(debug.some((b) => b.body.includes('baseConfigurationReference'))).toBe(true);
    for (const b of release) {
      expect(b.body).not.toContain('baseConfigurationReference');
      expect(b.body).not.toContain('CAPACITOR_DEBUG');
      expect(b.body).not.toMatch(/SWIFT_ACTIVE_COMPILATION_CONDITIONS = [^;]*DEBUG/);
    }
  });

  it('uses automatic signing with no hard-coded profile or certificate (a team ID is allowed: Xcode writes DEVELOPMENT_TEAM when the owner selects the team, and the owner checklist says to commit it)', () => {
    expect(pbxproj).toContain('CODE_SIGN_STYLE = Automatic;');
    expect(pbxproj).not.toMatch(/CODE_SIGN_STYLE = Manual;/);
    expect(pbxproj).not.toMatch(/PROVISIONING_PROFILE(_SPECIFIER)? = [^;"]+;/);
    expect(pbxproj).not.toMatch(/CODE_SIGN_IDENTITY\[sdk=iphoneos\*\] = "?(iPhone Distribution|Apple Distribution)/);
  });

  it('commits the signing team on the App target Debug and Release only (owner ruling 2026-12-23: an identifier, not a secret)', () => {
    expect(pbxproj.match(/DEVELOPMENT_TEAM = [A-Z0-9]{10};/g)).toHaveLength(2);
    expect(pbxproj).not.toMatch(/DEVELOPMENT_TEAM = "?";/);
  });

  it('Capacitor logs nothing: the bridge would otherwise print plugin payloads, including the stored session, from a Release build', async () => {
    const { default: config } = await import('../capacitor.config');
    expect(config.loggingBehavior).toBe('none');
    expect(config.appId).toBe('com.playracehorse.dominoes');
  });
});

describe('iOS project file integrity (entitlements + privacy manifest)', () => {
  it('defines every 24-hex object ID exactly once', () => {
    const defs = [...pbxproj.matchAll(/^\t\t([0-9A-F]{24}) \/\* .*? \*\/ = \{/gm)].map((m) => m[1]);
    expect(defs.length).toBeGreaterThan(10);
    const dupes = defs.filter((id, i) => defs.indexOf(id) !== i);
    expect(dupes).toEqual([]);
  });

  it('keeps the privacy manifest in the Resources build phase', () => {
    const resources = pbxproj.match(/\/\* Begin PBXResourcesBuildPhase section \*\/([\s\S]*?)\/\* End PBXResourcesBuildPhase section \*\//)?.[1] ?? '';
    expect(resources).toMatch(/PrivacyInfo\.xcprivacy in Resources/);
    const buildFile = pbxproj.match(/([0-9A-F]{24}) \/\* PrivacyInfo\.xcprivacy in Resources \*\/ = \{isa = PBXBuildFile; fileRef = ([0-9A-F]{24})/);
    expect(buildFile).not.toBeNull();
    expect(pbxproj).toMatch(new RegExp(`${buildFile![2]} /\\* PrivacyInfo\\.xcprivacy \\*/ = \\{isa = PBXFileReference`));
  });

  it('has App.entitlements in the App group and signs both configurations with it', () => {
    const ref = pbxproj.match(/([0-9A-F]{24}) \/\* App\.entitlements \*\/ = \{isa = PBXFileReference/)?.[1];
    expect(ref).toBeDefined();
    const group = pbxproj.match(/\/\* App \*\/ = \{\s*isa = PBXGroup;\s*children = \(([\s\S]*?)\);/)?.[1] ?? '';
    expect(group).toContain(`${ref} /* App.entitlements */`);
    expect(pbxproj.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g)).toHaveLength(2);
    expect(read('../ios/App/App/App.entitlements')).toContain('keychain-access-groups');
  });
});
