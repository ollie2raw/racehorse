import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Source-level guard for the cold-load budget. Modules the entry reaches through static imports are merged into app-core by
 * vite.config.ts, so the bundle ratchet's `forbidden` chunk list can never see them; this test is what keeps the heavy modules out of
 * that closure. A heavy module must be reached through `import()` (or `React.lazy`) from the entry, never a plain import.
 */
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const FORBIDDEN = ['/modules/match/runtime/botEngine', '/analyzer/', '/learn/lessonV2', '/modules/guided/', '/modules/fritz/botHeuristics'];
const EXTS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const e of EXTS) {
    const p = base + e;
    if (fs.existsSync(p) && fs.statSync(p).isFile() && /\.(tsx?)$/.test(p)) return p;
  }
  return null;
}

function staticImports(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;'"]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[2]) continue; // import type / export type
    if (m[1] === 'export' && !m[3]) continue;
    const clause = (m[3] ?? '').trim();
    if (/^\{\s*(type\s+[\w$]+(\s+as\s+[\w$]+)?\s*,?\s*)+\}\s*from$/.test(clause)) continue; // only inline type specifiers
    const r = resolveImport(file, m[4]);
    if (r) out.push(r);
  }
  return out;
}

function closure(entry: string): Map<string, string | null> {
  const prev = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  while (queue.length) {
    const f = queue.shift()!;
    for (const d of staticImports(f)) if (!prev.has(d)) { prev.set(d, f); queue.push(d); }
  }
  return prev;
}

describe('the entry static import closure', () => {
  it('walks a real graph (guards against the parser silently finding nothing)', () => {
    expect(closure(path.join(SRC, 'main.tsx')).size).toBeGreaterThan(200);
  });

  it('never reaches the bot engine, the review analyzer, the guided lessons or lesson content', () => {
    const prev = closure(path.join(SRC, 'main.tsx'));
    const offenders = [...prev.keys()]
      .map((f) => f.split(path.sep).join('/'))
      .filter((f) => FORBIDDEN.some((x) => f.includes(x)));
    const chains = offenders.map((f) => {
      const chain: string[] = [];
      for (let c: string | null | undefined = f; c; c = prev.get(c.split('/').join(path.sep))) chain.push(path.relative(SRC, c));
      return chain.reverse().join(' -> ');
    });
    expect(chains).toEqual([]);
  });
});
