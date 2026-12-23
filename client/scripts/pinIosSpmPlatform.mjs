#!/usr/bin/env node
/**
 * Runs after `cap sync ios` (see `build:ios`). Capacitor regenerates ios/App/CapApp-SPM/Package.swift from the Xcode project and writes only
 * the major iOS version (`.iOS(.v16)`), but the Keychain plugin package requires 16.4, so Xcode refuses to build. This pins the platform to the
 * exact IPHONEOS_DEPLOYMENT_TARGET of the Xcode project. Fails loudly if the template ever changes shape.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function deploymentTargetFromPbxproj(pbxproj) {
  const targets = new Set([...pbxproj.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([^;]+);/g)].map((m) => m[1].trim()));
  if (targets.size !== 1) throw new Error(`Expected exactly one IPHONEOS_DEPLOYMENT_TARGET in project.pbxproj, found: ${[...targets].join(', ') || 'none'}`);
  return [...targets][0];
}

export function pinSpmPlatform(packageSwift, target) {
  const re = /platforms: \[\.iOS\([^)]*\)\]/;
  if (!re.test(packageSwift)) throw new Error('CapApp-SPM/Package.swift has no `platforms: [.iOS(...)]` line to pin.');
  return packageSwift.replace(re, `platforms: [.iOS("${target}")]`);
}

/** Pins `<iosDir>/CapApp-SPM/Package.swift` to the deployment target in `<iosDir>/App.xcodeproj/project.pbxproj`. Returns the target. */
export function main(iosDir) {
  const target = deploymentTargetFromPbxproj(readFileSync(`${iosDir}App.xcodeproj/project.pbxproj`, 'utf8'));
  const file = `${iosDir}CapApp-SPM/Package.swift`;
  writeFileSync(file, pinSpmPlatform(readFileSync(file, 'utf8'), target));
  return target;
}

/** Compares real paths so a symlinked invocation path can never make the CLI silently skip. */
export function isEntryPoint(metaUrl, argv1) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

if (isEntryPoint(import.meta.url, process.argv[1])) {
  const target = main(fileURLToPath(new URL('../ios/App/', import.meta.url)));
  console.log(`[ios-spm] CapApp-SPM platform pinned to iOS ${target}`);
}
