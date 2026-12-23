/**
 * `cap sync ios` regenerates ios/App/CapApp-SPM/Package.swift and writes only the MAJOR iOS version (`.iOS(.v16)`) from the Xcode
 * deployment target (16.4). The Keychain plugin package declares iOS 16.4, so an unpinned sync makes Xcode fail with "requires minimum
 * platform version 16.4 ... but this target supports 16.0". These tests pin the repair step and the committed file.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deploymentTargetFromPbxproj, pinSpmPlatform } from './pinIosSpmPlatform.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const SYNC_OUTPUT = 'let package = Package(\n    name: "CapApp-SPM",\n    platforms: [.iOS(.v16)],\n    products: []\n)\n';

describe('pinSpmPlatform', () => {
  it('rewrites the major-only platform that cap sync writes to the exact deployment target', () => {
    expect(pinSpmPlatform(SYNC_OUTPUT, '16.4')).toContain('platforms: [.iOS("16.4")],');
  });
  it('is idempotent', () => {
    const once = pinSpmPlatform(SYNC_OUTPUT, '16.4');
    expect(pinSpmPlatform(once, '16.4')).toBe(once);
  });
  it('throws when there is no platforms line to pin (Capacitor changed its template)', () => {
    expect(() => pinSpmPlatform('let package = Package()', '16.4')).toThrow(/platforms/);
  });
  it('reads one consistent deployment target from the Xcode project, and refuses mixed ones', () => {
    expect(deploymentTargetFromPbxproj('IPHONEOS_DEPLOYMENT_TARGET = 16.4;\nIPHONEOS_DEPLOYMENT_TARGET = 16.4;')).toBe('16.4');
    expect(() => deploymentTargetFromPbxproj('IPHONEOS_DEPLOYMENT_TARGET = 16.4;\nIPHONEOS_DEPLOYMENT_TARGET = 17.0;')).toThrow();
    expect(() => deploymentTargetFromPbxproj('nothing')).toThrow();
  });
});

describe('committed CapApp-SPM/Package.swift', () => {
  const pkg = read('../ios/App/CapApp-SPM/Package.swift');
  const target = deploymentTargetFromPbxproj(read('../ios/App/App.xcodeproj/project.pbxproj'));
  it('declares the same platform as the app target, so the Keychain plugin (16.4) links', () => {
    expect(pkg).toContain(`platforms: [.iOS("${target}")],`);
  });
  it('links every native Capacitor plugin the web app depends on (share sheet included)', () => {
    const deps = JSON.parse(read('../package.json')).dependencies as Record<string, string>;
    expect(deps['@capacitor/share']).toBeDefined();
    expect(pkg).toContain('.product(name: "CapacitorShare", package: "CapacitorShare")');
  });
});
