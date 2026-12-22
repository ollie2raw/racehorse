/**
 * Prints the summary of a launch-spike result file again:  node --import tsx scripts/loadtest/printLaunchResult.ts <df-spike-N.json | quick-match-N.json> [...]
 * (dfSpike.ts and quickMatchLoad.ts call the same printers at the end of a run.)
 */
import { readFileSync } from 'node:fs';
import { fmt, printOps, printProcs } from './launchCommon';

type Common = { config: Record<string, unknown>; ops: Parameters<typeof printOps>[0]; procs: Parameters<typeof printProcs>[0]; server: Parameters<typeof printProcs>[1]; bgStart: string; bgEnd: string; requests: { total: number; errors: number; errorPct: number; byKind: Record<string, number> }; breaking: { isBreaking: boolean; reasons: string[] }; gateway: { buckets: Record<string, { n: number; errors: number; p50: number; p95: number; p99: number }> }; db: Record<string, number>; wallSeconds: number };

function gatewayTop(g: Common['gateway'], n = 8) {
  const rows = Object.entries(g.buckets).sort((a, b) => b[1].n - a[1].n).slice(0, n);
  console.log('database requests (gateway, top by count): ' + rows.map(([k, b]) => `${k} n=${b.n} err=${b.errors} p99=${fmt(b.p99)}ms`).join(' | '));
}
function verdict(c: Common) {
  console.log(c.breaking.isBreaking ? `BREAKING POINT REACHED at this level: ${c.breaking.reasons.join('; ')}` : 'within limits at this level (error rate, p99 and completion rules all held)');
}

export function printDfSpike(r: Common & { outcomes: Record<string, number>; failedAt: Record<string, number>; flow: Record<string, number | null>; attemptsCompletedInDb: number }) {
  console.log(`\n=== Daily Fritz launch spike: ${r.config.players} players, ramp ${r.config.rampSeconds}s, ${r.config.handsPerUser} hands each, wall ${fmt(r.wallSeconds, 1)}s ===`);
  console.log(`outcomes ${JSON.stringify(r.outcomes)}; failed at ${JSON.stringify(r.failedAt)}; attempts completed in the database ${r.attemptsCompletedInDb}`);
  console.log(`one player's whole run (start to leaderboard) ms p50/p95/p99/max: ${fmt(r.flow.p50)}/${fmt(r.flow.p95)}/${fmt(r.flow.p99)}/${fmt(r.flow.max)}`);
  console.log(`requests ${r.requests.total} (${fmt(r.requests.total / r.wallSeconds, 1)}/s), errors ${r.requests.errors} (${fmt(r.requests.errorPct, 2)}%) by kind ${JSON.stringify(r.requests.byKind)}`);
  printOps(r.ops);
  printProcs(r.procs, r.server, r.bgStart, r.bgEnd);
  gatewayTop(r.gateway);
  verdict(r);
}

export function printQuickMatch(r: Common & { outcomes: Record<string, number>; pairedPct: number; unpairedPct: number; wait: Record<string, number | null>; queueDepth: { max: number; mean: number; p95: number | null }; matchmakingMatchRows: number; pairingLoop: { passCostMs: Array<{ depth: number; ms: number }>; serverCpuPctDuringMinusIdle: number; serverCpuPctPerQueuedPlayerMean: number | null }; idleBaseline: Parameters<typeof printProcs>[0]; extra: Record<string, unknown> }) {
  console.log(`\n=== Quick Match load: ${r.config.players} searchers, ${r.config.arrival} arrival over ${r.config.rampSeconds}s, rating sd ${r.config.ratingSd}, wall ${fmt(r.wallSeconds, 1)}s ===`);
  console.log(`outcomes ${JSON.stringify(r.outcomes)}; paired ${fmt(r.pairedPct, 1)}%, UNPAIRED ${fmt(r.unpairedPct, 1)}% (gave up = would have played Fritz instead, server timeout, or never resolved); matchmaking_matches rows ${r.matchmakingMatchRows}`);
  console.log(`pairing wait ms (queue:join to queue:matched) n=${r.wait.n} p50/p95/p99/max ${fmt(r.wait.p50)}/${fmt(r.wait.p95)}/${fmt(r.wait.p99)}/${fmt(r.wait.max)}`);
  const g = (r as any).gaveUpAfterMs as { n: number; p50: number | null; max: number | null } | undefined;
  if (g?.n) console.log(`gave up (queue:leave, would play Fritz) n=${g.n}, after ms p50/max ${fmt(g.p50)}/${fmt(g.max)}`);
  console.log(`queue depth: max ${r.queueDepth.max} mean ${fmt(r.queueDepth.mean, 1)} p95 ${fmt(r.queueDepth.p95)}  (full series in the result file)`);
  console.log(`pairing loop: server cpu during queue phase ${fmt(r.procs.serverCpuPctMean)}% vs idle baseline ${fmt(r.idleBaseline.serverCpuPctMean)}% (difference ${fmt(r.pairingLoop.serverCpuPctDuringMinusIdle)} points); one pairing pass costs ms ${r.pairingLoop.passCostMs.map((p) => `${p.depth}:${p.ms.toFixed(2)}`).join(' ')} (worst case, nobody pairs)`);
  console.log(`requests ${r.requests.total}, errors ${r.requests.errors} (${fmt(r.requests.errorPct, 2)}%) by kind ${JSON.stringify(r.requests.byKind)}; extra ${JSON.stringify(r.extra)}`);
  printOps(r.ops);
  printProcs(r.procs, r.server, r.bgStart, r.bgEnd);
  const pl = (r as any).play as null | { seatsPlaying: number; gamesFinished: number; seatsGameOver: number; seatsTimedOut: number; picksSent: number; movesSent: number; drawsSent: number; passesSent: number; handReadySent: number; rejected: Record<string, number>; rejectedTotal: number; ackTimeouts: number; playSeconds: number; ackMs: { n: number; ok: number; p50: number; p95: number; p99: number; max: number } | null; server: Parameters<typeof printProcs>[1] | null; procs: Parameters<typeof printProcs>[0] | null };
  if (pl) {
    console.log(`play phase (--play-moves): ${pl.seatsPlaying} seats played over ${fmt(pl.playSeconds, 1)}s; games finished ${pl.gamesFinished} (${pl.seatsGameOver} seats saw game over, ${pl.seatsTimedOut} seats hit --play-seconds); pregame picks ${pl.picksSent}, moves ${pl.movesSent}, draws ${pl.drawsSent}, passes ${pl.passesSent}, hand:ready ${pl.handReadySent}`);
    console.log(`  actions rejected ${pl.rejectedTotal} ${JSON.stringify(pl.rejected)}, ack timeouts ${pl.ackTimeouts}; game:action ack ms n=${pl.ackMs?.n ?? 0} p50/p95/p99/max ${fmt(pl.ackMs?.p50 ?? null)}/${fmt(pl.ackMs?.p95 ?? null)}/${fmt(pl.ackMs?.p99 ?? null)}/${fmt(pl.ackMs?.max ?? null)}`);
    if (pl.server && pl.procs) { console.log('  server during the play phase only:'); printProcs(pl.procs, pl.server, r.bgStart, r.bgEnd); }
  }
  gatewayTop(r.gateway);
  verdict(r);
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('usage: printLaunchResult.ts <result.json> [...]'); process.exit(2); }
  for (const f of files) {
    const r = JSON.parse(readFileSync(f, 'utf8'));
    if (r.kind === 'df-spike') printDfSpike(r); else if (r.kind === 'quick-match') printQuickMatch(r); else console.error(`${f}: unknown result kind`);
  }
}
