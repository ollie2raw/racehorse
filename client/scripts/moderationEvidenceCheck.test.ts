// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { assertOutsideGit, checkEvidence, formatReport, REQUIRED_STEMS } from '../../scripts/moderationEvidenceCheck.mjs';

let root: string;
let dir: string;
const put = (name: string, bytes = 3) => writeFileSync(join(dir, name), Buffer.alloc(bytes, 1));
const fillAll = () => { for (const s of REQUIRED_STEMS as string[]) put(`${s}.png`); };

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'mod-evidence-')); dir = join(root, '2030-01-05'); mkdirSync(dir); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('checkEvidence', () => {
  it('passes a complete folder (any allowed extension)', () => {
    fillAll();
    put('S4-ab.png', 3);
    const r = checkEvidence(dir);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('lists missing stems', () => {
    fillAll();
    rmSync(join(dir, 'S5c-friends-A-after.png'));
    const r = checkEvidence(dir);
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['S5c-friends-A-after']);
    expect(formatReport(r)).toContain('S5c-friends-A-after');
  });

  it('treats a zero-byte file as missing', () => {
    fillAll();
    put('S1-friends-list-A.png', 0);
    const r = checkEvidence(dir);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain('zero-byte');
  });

  it('flags unexpected names, e-mail-looking names and bad extensions, ignores optional stems', () => {
    fillAll();
    put('S7c-auto-reply.png');
    put('notes.docx');
    put('someone@example.com.png');
    const r = checkEvidence(dir);
    const text = r.problems.join('\n');
    expect(text).toContain('notes.docx');
    expect(text).toContain('someone@example.com.png');
    expect(text).not.toContain('S7c-auto-reply');
  });
});

describe('assertOutsideGit', () => {
  it('refuses a path with .. and a path inside a git checkout', () => {
    expect(() => assertOutsideGit('/tmp/../etc')).toThrow(/\.\./);
    mkdirSync(join(root, '.git'));
    expect(() => assertOutsideGit(dir)).toThrow(/git checkout/);
  });
  it('requires an argument', () => {
    expect(() => assertOutsideGit(undefined)).toThrow(/usage/);
  });
});
