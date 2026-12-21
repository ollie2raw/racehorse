/** Prints one markdown table row set per level-<N>.json in a directory:  tsx summarize.ts DIR */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2]!;
const files = readdirSync(dir).filter((f) => /^level-\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(6)) - parseInt(b.slice(6)));
const f = (v: unknown, d = 1) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : 'n/a');
for (const file of files) {
  const r = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const sec = r.gateway.elapsedMs / 1000;
  const gb = r.gateway.buckets as Record<string, { n: number; reqBytes: number; resBytes: number; p95: number; p99: number }>;
  const writes = Object.entries(gb).filter(([k]) => !k.startsWith('GET '));
  const wn = writes.reduce((s, [, b]) => s + b.n, 0), wb = writes.reduce((s, [, b]) => s + b.reqBytes, 0);
  const lm = Object.entries(gb).reduce((s, [, b]) => s + b.n * b.p99, 0) / Math.max(1, r.gateway.total.n);
  console.log(`### level ${r.config.players} (${r.config.mix.activePairs} active pairs, ${r.config.mix.churnPairs} churn pairs, ${r.config.mix.idle} idle; ${r.config.workers} loadgen workers)`);
  console.log(`ack ms p50/p95/p99/max: ${f(r.ack.p50)}/${f(r.ack.p95)}/${f(r.ack.p99)}/${f(r.ack.max)} (n=${r.ack.steadyN}, ${f(r.ack.steadyN / r.ack.steadySec)}/s); post-restart p50/p95/p99: ${f(r.ack.postP50)}/${f(r.ack.postP95)}/${f(r.ack.postP99)} (n=${r.ack.postRestartN})`);
  console.log(`event loop lag ms (probe-adjusted) mean ${f(r.server.lagMeanMs)} p99(median window) ${f(r.server.lagP99Ms)} worst-window p99 ${f(r.server.lagP99WorstWindowMs)} max ${f(r.server.lagMaxMs)}`);
  console.log(`server cpu% (own probe) mean ${f(r.server.cpuPctMean, 0)} p95 ${f(r.server.cpuPctP95, 0)} max ${f(r.server.cpuPctMax, 0)}; rss MiB idle ${f(r.server.rssMiBIdle, 0)} peak ${f(r.server.rssMiBSteadyMax, 0)}; heap peak ${f(r.server.heapMiBSteadyMax, 0)}`);
  console.log(`cpu% (ps) server ${f(r.procs.serverCpuPct, 0)} gateway ${f(r.procs.gatewayCpuPct, 0)} postgrest ${f(r.procs.postgrestCpuPct, 0)} postgres ${f(r.procs.postgresCpuPct, 0)} loadgen ${f(r.procs.loadgenCpuPct, 0)}; background mean ${f(r.procs.backgroundCpuPctMean, 0)} max ${f(r.procs.backgroundCpuPctMax, 0)}; load ${r.procs.loadAvgSamples.join(' | ')}`);
  console.log(`db: ${f(wn / sec)} write req/s, ${f(wb / sec / 1024, 0)} KiB/s request bytes (gateway); WAL ${f(r.db.walBytes / sec / 1024, 0)} KiB/s; tuples ins/upd/del ${r.db.tupInserted}/${r.db.tupUpdated}/${r.db.tupDeleted}; pg mean exec ${r.db.statementsAgg}; gateway-weighted p99 ${f(lm)} ms; all req ${f(r.gateway.total.n / sec)}/s`);
  console.log(`clients: connects ${r.clients.connects} errors ${r.clients.connectErrors} disconnects ${r.clients.disconnects} reconnects ${r.clients.reconnects} rejoin ok/fail ${r.clients.rejoinOk}/${r.clients.rejoinFail} rejoinOp p50/p95 -; games started/completed/abandoned ${r.clients.gamesStarted}/${r.clients.gamesCompleted}/${r.clients.gamesAbandoned}; ackErrors ${JSON.stringify(r.ackErrors)} ackTimeouts ${r.ackTimeouts} setupFail ${JSON.stringify(r.clients.setupFail)}`);
  console.log(`restart: ${JSON.stringify(r.restart)}; bgStart ${r.bgStart.loadavg} top ${r.bgStart.top5.slice(0, 3).map((p: any) => `${p.cpu}% ${p.cmd.slice(0, 40)}`).join('; ')}; bgEnd ${r.bgEnd.loadavg} top ${r.bgEnd.top5.slice(0, 3).map((p: any) => `${p.cpu}% ${p.cmd.slice(0, 40)}`).join('; ')}`);
  console.log('');
}
