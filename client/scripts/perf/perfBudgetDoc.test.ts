// Keeps docs/perf-budget.md honest: the numbers it quotes must equal the ones the checks enforce, so the document cannot drift
// from client/scripts/perf/perf-budgets.json, client/scripts/checkBundleRatchet.mjs or the workflow triggers again.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module without types
import { GZIP_TOLERANCE_BYTES, TOLERANCE_BYTES, TRACKED_MIN_BYTES } from '../checkBundleRatchet.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..', '..');
const doc = readFileSync(join(REPO, 'docs', 'perf-budget.md'), 'utf8');
const budgets = JSON.parse(readFileSync(join(HERE, 'perf-budgets.json'), 'utf8')) as Record<string, Record<string, { min?: number; max?: number }>>;
const workflow = readFileSync(join(REPO, '.github', 'workflows', 'perf-budgets.yml'), 'utf8');

const num = (cell: string): number | undefined => (cell.trim() === '-' ? undefined : Number(cell.replace(/[,\s]/g, '')));

function block(name: string): string[][] {
  const m = doc.match(new RegExp(`<!-- ${name}:begin -->([\\s\\S]*?)<!-- ${name}:end -->`));
  if (!m) throw new Error(`docs/perf-budget.md has no <!-- ${name}:begin --> ... <!-- ${name}:end --> block`);
  return m[1]
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|') && !/^\|[-\s|]+\|$/.test(l))
    .slice(1) // header row
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim().replace(/`/g, '')));
}

describe('docs/perf-budget.md matches the enforced numbers', () => {
  it('quotes every perf-budgets.json min and max exactly, and nothing else', () => {
    const quoted = new Map(block('perf-budget-numbers').map(([key, min, max]) => [key, { min: num(min), max: num(max) }]));
    const actual = new Map<string, { min?: number; max?: number }>();
    for (const [tier, checks] of Object.entries(budgets)) {
      if (tier.startsWith('_')) continue;
      for (const [name, limits] of Object.entries(checks)) actual.set(`${tier}.${name}`, { min: limits.min, max: limits.max });
    }
    expect([...quoted.keys()].sort()).toEqual([...actual.keys()].sort());
    for (const [key, limits] of actual) expect(quoted.get(key), key).toEqual(limits);
  });

  it('quotes the bundle ratchet tolerances from checkBundleRatchet.mjs', () => {
    const quoted = Object.fromEntries(block('perf-budget-ratchet').map(([k, v]) => [k.split(' ')[0], num(v)]));
    expect(quoted).toEqual({ TOLERANCE_BYTES, GZIP_TOLERANCE_BYTES, TRACKED_MIN_BYTES });
  });

  it('states how many Tier 1 budgets there are', () => {
    const m = doc.match(/<!-- perf-budget-tier1-count: (\d+) -->/);
    expect(m, 'tier1 count marker').not.toBeNull();
    expect(Number(m![1])).toBe(Object.keys(budgets.tier1).length);
  });

  it('states the triggers the Perf Budgets workflow really has', () => {
    const m = doc.match(/<!-- perf-budget-triggers: ([a-z_, ]+) -->/);
    expect(m, 'triggers marker').not.toBeNull();
    const onBlock = workflow.match(/^on:\n([\s\S]*?)^(?=\S)/m)?.[1] ?? '';
    const actual = [...onBlock.matchAll(/^ {2}([a-z_]+):/gm)].map((x) => x[1]).sort();
    expect(m![1].split(',').map((s) => s.trim()).sort()).toEqual(actual);
  });

  it('keeps the Tier 2 job report-only', () => {
    expect(workflow).toMatch(/tier2:[\s\S]*?continue-on-error: true/);
  });
});
