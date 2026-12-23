#!/usr/bin/env node
/**
 * Runs after `cap sync ios` (see `build:ios`). Capacitor regenerates ios/App/CapApp-SPM/Package.swift from the Xcode project and writes only
 * the major iOS version (`.iOS(.v16)`), but the Keychain plugin package requires 16.4, so Xcode refuses to build. This pins the platform to the
 * exact IPHONEOS_DEPLOYMENT_TARGET of the Xcode project. Fails loudly if the template ever changes shape.
 */
import { readFileSync, writeFileSync } from 'node:fs';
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ios = fileURLToPath(new URL('../ios/App/', import.meta.url));
  const target = deploymentTargetFromPbxproj(readFileSync(`${ios}App.xcodeproj/project.pbxproj`, 'utf8'));
  const file = `${ios}CapApp-SPM/Package.swift`;
  writeFileSync(file, pinSpmPlatform(readFileSync(file, 'utf8'), target));
  console.log(`[ios-spm] CapApp-SPM platform pinned to iOS ${target}`);
}
