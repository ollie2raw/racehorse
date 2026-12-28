// @vitest-environment node
/**
 * The shipping bundle ID is com.playracehorse.dominoes and locks at the first upload. No tracked file may still carry the
 * earlier ID: a leftover in code, project settings or an owner runbook would register or look up the wrong app.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = './';
const repoRoot = fileURLToPath(new URL(`${here}../../`, import.meta.url)); // variable, not a literal: see iosProjectSettings.test.ts

// Built from parts so this file does not match itself.
const parts = ['com', 'racehorse', 'dominoes'];
const OLD_IDS = [parts.join('.'), parts.join('/')];

describe('iOS bundle ID', () => {
  it('no tracked file carries the retired bundle ID', () => {
    const patterns = OLD_IDS.flatMap((id) => ['-e', id]);
    const result = spawnSync('git', ['-C', repoRoot, 'grep', '-I', '-i', '-n', '-F', ...patterns], { encoding: 'utf8' });
    // git grep exits 1 for "no match" and 0 for a match; anything else means the check did not run.
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe('');
    expect(result.status).toBe(1);
  });
});
