/**
 * Attributes the gateway request log of a single-pair run to moves, hands and games.
 *   tsx analyze-writepath.ts <writepath-requests-N.json> <writepath-lg-N.json>
 */
import { readFileSync } from 'node:fs';

type Req = { t: number; key: string; rq: number; rs: number; ms: number; fields?: Record<string, number> };
const reqs = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Req[];
const lg = JSON.parse(readFileSync(process.argv[3]!, 'utf8')) as { events: Array<[number, string]> };
const ev = lg.events;
const starts = ev.filter((e) => e[1] === 'gamestart').map((e) => e[0]);
const ends = ev.filter((e) => e[1] === 'gameend:over').map((e) => e[0]);
const games: Array<{ from: number; to: number }> = [];
for (const s of starts) { const e = ends.find((x) => x > s); if (e && !games.some((g) => g.from === s)) games.push({ from: s, to: e + 3000 }); }
const out: Record<string, unknown>[] = [];
for (const g of games) {
  const inWin = (t: number) => t >= g.from - 500 && t <= g.to;
  const evs = ev.filter((e) => inWin(e[0]));
  const moves = evs.filter((e) => e[1] === 'move:MOVE').length;
  const draws = evs.filter((e) => e[1] === 'move:DRAW').length;
  const passes = evs.filter((e) => e[1] === 'move:PASS').length;
  const hands = evs.filter((e) => e[1] === 'handover').length;
  const rs = reqs.filter((r) => inWin(r.t));
  const by: Record<string, { n: number; rq: number; rs: number; fieldBytes: Record<string, number> }> = {};
  for (const r of rs) {
    const b = (by[r.key] ??= { n: 0, rq: 0, rs: 0, fieldBytes: {} });
    b.n += 1; b.rq += r.rq; b.rs += r.rs;
    for (const [k, v] of Object.entries(r.fields ?? {})) b.fieldBytes[k] = (b.fieldBytes[k] ?? 0) + v;
  }
  const writes = rs.filter((r) => !r.key.startsWith('GET '));
  const actions = moves + draws + passes;
  out.push({
    gameSeconds: (g.to - 3000 - g.from) / 1000, actions, moves, draws, passes, hands,
    totalRequests: rs.length, writeRequests: writes.length, writeBytes: writes.reduce((s, r) => s + r.rq, 0), readResponseBytes: rs.filter((r) => r.key.startsWith('GET ')).reduce((s, r) => s + r.rs, 0),
    perAction: { writeRequests: writes.length / actions, writeBytes: writes.reduce((s, r) => s + r.rq, 0) / actions },
    perHand: { writeRequests: writes.length / hands, writeBytes: writes.reduce((s, r) => s + r.rq, 0) / hands },
    byKey: Object.fromEntries(Object.entries(by).sort((a, b) => b[1].rq - a[1].rq).map(([k, v]) => [k, { n: v.n, reqBytes: v.rq, resBytes: v.rs, meanReqBytes: Math.round(v.rq / v.n), fieldMeanBytes: Object.fromEntries(Object.entries(v.fieldBytes).map(([f, x]) => [f, Math.round(x / v.n)]).filter(([, x]) => (x as number) > 50)) }])),
  });
}
console.log(JSON.stringify(out, null, 1));
