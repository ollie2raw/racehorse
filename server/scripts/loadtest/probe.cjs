// Preloaded into the server under test (node --require). Samples the process every second and appends JSON lines to
// $LOADTEST_PROBE_FILE: event-loop delay histogram (reset each sample), CPU, memory, active handles. No server code changes.
const { monitorEventLoopDelay } = require('node:perf_hooks');
const fs = require('node:fs');
const file = process.env.LOADTEST_PROBE_FILE;
if (file) {
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  let lastCpu = process.cpuUsage();
  let lastT = process.hrtime.bigint();
  setInterval(() => {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage();
    const wallUs = Number(now - lastT) / 1000;
    const cpuPct = ((cpu.user - lastCpu.user + cpu.system - lastCpu.system) / wallUs) * 100;
    lastCpu = cpu; lastT = now;
    const m = process.memoryUsage();
    const row = {
      t: Date.now(),
      lagMeanMs: h.mean / 1e6, lagP50Ms: h.percentile(50) / 1e6, lagP99Ms: h.percentile(99) / 1e6, lagMaxMs: h.max / 1e6,
      cpuPct, rss: m.rss, heapUsed: m.heapUsed, external: m.external,
      handles: (process._getActiveHandles?.() ?? []).length,
    };
    h.reset();
    fs.appendFile(file, JSON.stringify(row) + '\n', () => {});
  }, 1000).unref();
}
