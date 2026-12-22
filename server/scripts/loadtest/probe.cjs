// Preloaded into the server under test (node --require). Samples the process every second and appends JSON lines to
// $LOADTEST_PROBE_FILE: event-loop delay histogram (reset each sample), CPU, memory, active handles. No server code changes.
// With LT_GC_PROBE=1 (the runner then starts the server with --expose-gc) it also forces a full collection every 10 s and records the heap that SURVIVES it
// (`heapAfterGc`): retained memory, as opposed to `heapUsed`, which includes garbage not yet collected. Forced collections add small pauses: use it for
// memory questions, not for latency numbers.
const { monitorEventLoopDelay } = require('node:perf_hooks');
const fs = require('node:fs');
const file = process.env.LOADTEST_PROBE_FILE;
if (file) {
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  let lastCpu = process.cpuUsage();
  let lastT = process.hrtime.bigint();
  let tick = 0;
  const gcProbe = process.env.LT_GC_PROBE === '1' && typeof global.gc === 'function';
  setInterval(() => {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage();
    const wallUs = Number(now - lastT) / 1000;
    const cpuPct = ((cpu.user - lastCpu.user + cpu.system - lastCpu.system) / wallUs) * 100;
    lastCpu = cpu; lastT = now;
    tick += 1;
    let heapAfterGc;
    if (gcProbe && tick % 10 === 0) { global.gc(); heapAfterGc = process.memoryUsage().heapUsed; }
    const m = process.memoryUsage();
    const row = {
      t: Date.now(),
      lagMeanMs: h.mean / 1e6, lagP50Ms: h.percentile(50) / 1e6, lagP99Ms: h.percentile(99) / 1e6, lagMaxMs: h.max / 1e6,
      cpuPct, rss: m.rss, heapUsed: m.heapUsed, external: m.external,
      handles: (process._getActiveHandles?.() ?? []).length,
      ...(heapAfterGc === undefined ? {} : { heapAfterGc }),
    };
    h.reset();
    fs.appendFile(file, JSON.stringify(row) + '\n', () => {});
  }, 1000).unref();
}
