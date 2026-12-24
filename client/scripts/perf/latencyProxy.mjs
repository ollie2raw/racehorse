#!/usr/bin/env node
/**
 * TCP latency proxy for measurement: node scripts/perf/latencyProxy.mjs <listenPort> <targetPort> <oneWayDelayMs>
 *
 * Chrome's DevTools network throttling does not shape WebSocket frames, so a throttled multiplayer run needs the delay on the wire.
 * Every chunk is held for the one-way delay in each direction (order preserved). No bandwidth shaping; round trip = 2 x delay.
 * Importable: `startLatencyProxy({ listenPort, targetPort, oneWayDelayMs })` resolves with `{ close, setDelay }`.
 */
import net from 'node:net';
import { fileURLToPath } from 'node:url';

export function startLatencyProxy({ listenPort, targetPort, oneWayDelayMs = 0, targetHost = '127.0.0.1' }) {
  let delay = oneWayDelayMs;
  const sockets = new Set();
  const pipeDelayed = (from, to) => {
    let chain = Promise.resolve();
    from.on('data', (chunk) => {
      const due = Date.now() + delay;
      chain = chain.then(async () => {
        const wait = due - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (!to.destroyed) to.write(chunk);
      });
    });
    from.on('end', () => { chain = chain.then(() => { if (!to.destroyed) to.end(); }); });
  };
  const server = net.createServer((client) => {
    const upstream = net.connect(targetPort, targetHost);
    sockets.add(client); sockets.add(upstream);
    pipeDelayed(client, upstream);
    pipeDelayed(upstream, client);
    const drop = () => { client.destroy(); upstream.destroy(); sockets.delete(client); sockets.delete(upstream); };
    client.on('error', drop); upstream.on('error', drop); client.on('close', drop); upstream.on('close', drop);
  });
  return new Promise((resolve) => {
    server.listen(listenPort, () => resolve({ close: () => { for (const s of sockets) s.destroy(); server.close(); }, setDelay: (ms) => { delay = ms; } }));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [listenPort, targetPort, delay = '0'] = process.argv.slice(2).map(Number);
  await startLatencyProxy({ listenPort, targetPort, oneWayDelayMs: delay });
  console.log(`latency proxy :${listenPort} -> :${targetPort}, ${delay} ms each way`);
}
