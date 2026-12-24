// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { assertOutsideGit, checkRecordings, formatReport } from '../../scripts/phoneGateRecordingsCheck.mjs';

let root: string;
let build: string;
const pad = (n: number) => String(n).padStart(2, '0');
const put = (phone: string, file: string, bytes = 4) => {
  mkdirSync(join(build, `phone-${phone}`), { recursive: true });
  writeFileSync(join(build, `phone-${phone}`, file), Buffer.alloc(bytes, 1)); // tiny fake bytes, not a recording
};
const fill = (phone: string, upTo = 12) => { for (let f = 1; f <= upTo; f++) put(phone, `flow-${pad(f)}-${phone}-2030-01-02.mov`); };

const screens = () => { for (const p of ['A', 'B']) writeFileSync(join(build, `build-screen-${p}.png`), 'x'); };
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'phone-gate-')); build = join(root, '1.0-1'); mkdirSync(build); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('checkRecordings', () => {
  it('passes a complete, clean folder', () => {
    fill('A'); fill('B'); screens();
    const r = checkRecordings(build);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('requires a build-number screenshot per phone', () => {
    fill('A'); fill('B'); writeFileSync(join(build, 'build-screen-A.png'), 'x');
    const r = checkRecordings(build);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain('build-screen-B.png');
    expect(r.problems.join('\n')).not.toContain('build-screen-A.png');
  });

  it('reports missing flows per phone', () => {
    fill('A'); fill('B', 10);
    const r = checkRecordings(build);
    expect(r.ok).toBe(false);
    expect(r.missing.A).toEqual([]);
    expect(r.missing.B).toEqual(['11', '12']);
    expect(formatReport(r)).toContain('Missing on phone B: 11 12');
  });

  it('flags zero-byte files and does not count them as coverage', () => {
    fill('A'); fill('B', 11); put('B', 'flow-12-B-2030-01-02.mov', 0);
    const r = checkRecordings(build);
    expect(r.problems.join('\n')).toContain('phone-B/flow-12-B-2030-01-02.mov: zero-byte file');
    expect(r.missing.B).toEqual(['12']);
    expect(formatReport(r)).toContain('EMPTY');
  });

  it('flags bad names, wrong phone letter, out-of-range flows and stray entries', () => {
    fill('A'); fill('B');
    put('A', 'flow5-A-2030-01-02.mov'); put('A', 'flow-05-B-2030-01-03.mov'); put('B', 'flow-13-B-2030-01-02.mov');
    writeFileSync(join(build, 'notes.txt'), 'x');
    const text = checkRecordings(build).problems.join('\n');
    expect(text).toContain('name does not match');
    expect(text).toContain('phone letter B does not match the folder');
    expect(text).toContain('flow number 13');
    expect(text).toContain('unexpected entry "notes.txt"');
  });

  it('accepts reruns and D1 extras, and flags base clips on two dates', () => {
    fill('A'); fill('B'); screens();
    put('A', 'flow-05-A-2030-01-02-rerun1.mov'); put('B', 'flow-02-B-2030-01-02-D1-tile-sound.mov');
    let r = checkRecordings(build);
    expect(r.problems).toEqual([]);
    expect(formatReport(r)).toContain('+1 rerun');
    put('A', 'flow-07-A-2030-01-09.mov');
    r = checkRecordings(build);
    expect(r.problems.join('\n')).toContain('flow 07 has base clips for 2 different dates');
  });

  it('flags a bad build folder name and a missing phone folder', () => {
    const odd = join(root, 'latest'); mkdirSync(odd);
    const r = checkRecordings(odd);
    expect(r.problems.join('\n')).toContain('should look like <version>-<build>');
    expect(r.problems.join('\n')).toContain('missing folder phone-A');
  });

  it('flags a symlinked clip instead of following it', () => {
    fill('A'); fill('B', 11);
    writeFileSync(join(root, 'target.mov'), 'x');
    symlinkSync(join(root, 'target.mov'), join(build, 'phone-B', 'flow-12-B-2030-01-02.mov'));
    expect(checkRecordings(build).problems.join('\n')).toContain('not a regular file');
  });
});

describe('assertOutsideGit', () => {
  it('accepts a folder outside any checkout', () => { expect(assertOutsideGit(build)).toBe(build); });
  it('refuses a folder inside a checkout, even one not yet created', () => {
    mkdirSync(join(root, '.git'));
    expect(() => assertOutsideGit(join(root, 'sub', 'new'))).toThrow(/inside a git checkout/);
  });
  it('refuses .. and an empty argument', () => {
    expect(() => assertOutsideGit(`${build}/../x`)).toThrow(/\.\./);
    expect(() => assertOutsideGit(undefined)).toThrow(/usage/);
  });
});
