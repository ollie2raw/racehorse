/**
 * Aggregates a V8 .cpuprofile into self time by function and by source area.
 *   tsx analyze-profile.ts <file.cpuprofile> [topN]
 */
import { readFileSync } from 'node:fs';

type Node = { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] };
const prof = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { nodes: Node[]; samples: number[]; timeDeltas: number[]; startTime: number; endTime: number };
const topN = Number(process.argv[3] ?? 25);
const byId = new Map(prof.nodes.map((n) => [n.id, n]));
const self = new Map<number, number>();
prof.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (prof.timeDeltas[i] ?? 0)));
const total = [...self.values()].reduce((a, b) => a + b, 0);
const area = (url: string) => {
  if (!url) return '(native/idle/gc)';
  if (url.startsWith('node:')) return `node:${url.slice(5).split('/')[0]}`;
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(url);
  if (m) return `pkg:${m[1]}`;
  const s = /server\/src\/([^/]+(?:\/[^/]+)?)/.exec(url) ?? /packages\/([^/]+)/.exec(url);
  return s ? `src:${s[1]}` : url.split('/').slice(-2).join('/');
};
const fn = new Map<string, number>(); const ar = new Map<string, number>();
for (const [id, t] of self) {
  const n = byId.get(id)!;
  const f = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').slice(-2).join('/')}:${n.callFrame.lineNumber + 1}`;
  fn.set(f, (fn.get(f) ?? 0) + t);
  ar.set(area(n.callFrame.url), (ar.get(area(n.callFrame.url)) ?? 0) + t);
}
const fmt = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, topN).map(([k, v]) => `${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`).join('\n');
console.log(`profile wall ${((prof.endTime - prof.startTime) / 1e6).toFixed(1)} s; sampled ${(total / 1e6).toFixed(1)} s`);
console.log('--- by area ---\n' + fmt(ar));
console.log('--- by function (self) ---\n' + fmt(fn));
