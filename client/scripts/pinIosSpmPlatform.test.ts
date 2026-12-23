/**
 * `cap sync ios` regenerates ios/App/CapApp-SPM/Package.swift and writes only the MAJOR iOS version (`.iOS(.v16)`) from the Xcode
 * deployment target (16.4). The Keychain plugin package declares iOS 16.4, so an unpinned sync makes Xcode fail with "requires minimum
 * platform version 16.4 ... but this target supports 16.0". These tests pin the repair step and the committed file.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deploymentTargetFromPbxproj, isEntryPoint, main, pinSpmPlatform } from './pinIosSpmPlatform.mjs';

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
    expect(() => pinSpmPlatform('let package = Package()', '16.4')).toThrow(/no `platforms: \[\.iOS/);
  });
  it('reads one consistent deployment target from the Xcode project, and refuses mixed ones', () => {
    expect(deploymentTargetFromPbxproj('IPHONEOS_DEPLOYMENT_TARGET = 16.4;\nIPHONEOS_DEPLOYMENT_TARGET = 16.4;')).toBe('16.4');
    expect(() => deploymentTargetFromPbxproj('IPHONEOS_DEPLOYMENT_TARGET = 16.4;\nIPHONEOS_DEPLOYMENT_TARGET = 17.0;')).toThrow(/exactly one IPHONEOS_DEPLOYMENT_TARGET.*16\.4, 17\.0/);
    expect(() => deploymentTargetFromPbxproj('nothing')).toThrow(/found: none/);
  });
});

describe('CLI and main()', () => {
  const scriptRel = './pinIosSpmPlatform.mjs'; // variable: Vite rewrites literal new URL(...) as an asset
  const script = fileURLToPath(new URL(scriptRel, import.meta.url));
  const setup = (pbx: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'pin-spm-'));
    const ios = `${dir}/ios/App/`;
    mkdirSync(`${ios}App.xcodeproj`, { recursive: true });
    mkdirSync(`${ios}CapApp-SPM`, { recursive: true });
    writeFileSync(`${ios}App.xcodeproj/project.pbxproj`, pbx);
    writeFileSync(`${ios}CapApp-SPM/Package.swift`, SYNC_OUTPUT);
    return { dir, ios, pkg: `${ios}CapApp-SPM/Package.swift` };
  };
  const PBX = 'IPHONEOS_DEPLOYMENT_TARGET = 16.4;\nIPHONEOS_DEPLOYMENT_TARGET = 16.4;';

  it('main() writes the pinned platform and is idempotent', () => {
    const t = setup(PBX);
    try {
      expect(main(t.ios)).toBe('16.4');
      const once = readFileSync(t.pkg, 'utf8');
      expect(once).toContain('platforms: [.iOS("16.4")],');
      main(t.ios);
      expect(readFileSync(t.pkg, 'utf8')).toBe(once);
    } finally {
      rmSync(t.dir, { recursive: true, force: true });
    }
  });
  it('main() fails loudly and leaves the file alone on a Debug/Release mismatch', () => {
    const t = setup('IPHONEOS_DEPLOYMENT_TARGET = 16.4;\nIPHONEOS_DEPLOYMENT_TARGET = 17.0;');
    try {
      expect(() => main(t.ios)).toThrow(/exactly one IPHONEOS_DEPLOYMENT_TARGET/);
      expect(readFileSync(t.pkg, 'utf8')).toBe(SYNC_OUTPUT);
    } finally {
      rmSync(t.dir, { recursive: true, force: true });
    }
  });
  it('isEntryPoint is true for the real path and for a symlink to it, false otherwise', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pin-link-'));
    try {
      const link = join(dir, 'link.mjs');
      symlinkSync(script, link);
      const url = new URL(`file://${script}`).href;
      expect(isEntryPoint(url, script)).toBe(true);
      expect(isEntryPoint(url, link)).toBe(true);
      expect(isEntryPoint(url, undefined)).toBe(false);
      expect(isEntryPoint(url, join(dir, 'missing.mjs'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('running the script through a symlink does not silently skip (it executes and reports the pin)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pin-run-'));
    try {
      const link = join(dir, 'link.mjs');
      symlinkSync(script, link);
      const before = read('../ios/App/CapApp-SPM/Package.swift');
      const out = execFileSync(process.execPath, [link], { encoding: 'utf8' });
      expect(out).toContain('pinned to iOS 16.4');
      expect(read('../ios/App/CapApp-SPM/Package.swift')).toBe(before); // committed file is already pinned
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
