/**
 * For a V8 .cpuprofile: the application-level callers (first frames under server/src) of the given self-time function name,
 * and the inclusive share of each server/src function.   tsx analyze-callers.ts <file.cpuprofile> <functionName>
 */
import { readFileSync } from 'node:fs';

type Node = { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] };
const prof = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { nodes: Node[]; samples: number[]; timeDeltas: number[] };
const target = process.argv[3]!;
const parent = new Map<number, number>();
const byId = new Map(prof.nodes.map((n) => [n.id, n]));
for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const self = new Map<number, number>();
prof.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (prof.timeDeltas[i] ?? 0)));
const total = [...self.values()].reduce((a, b) => a + b, 0);
const callers = new Map<string, number>();
const inclusive = new Map<string, number>();
for (const [id, t] of self) {
  const seen = new Set<string>();
  let cur: number | undefined = id; let firstApp: string | null = null;
  while (cur !== undefined) {
    const n = byId.get(cur)!;
    if (/server\/src\//.test(n.callFrame.url)) {
      const key = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('server/src/')[1]}:${n.callFrame.lineNumber + 1}`;
      if (!firstApp) firstApp = key;
      if (!seen.has(key)) { seen.add(key); inclusive.set(key, (inclusive.get(key) ?? 0) + t); }
    }
    cur = parent.get(cur);
  }
  if (byId.get(id)!.callFrame.functionName === target) callers.set(firstApp ?? '(no app frame)', (callers.get(firstApp ?? '(no app frame)') ?? 0) + t);
}
const fmt = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`).join('\n');
console.log(`--- first server/src caller of ${target} (share of wall) ---\n${fmt(callers, 8)}\n--- inclusive share of server/src functions ---\n${fmt(inclusive, 16)}`);
