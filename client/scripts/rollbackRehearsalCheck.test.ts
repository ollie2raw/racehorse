import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .mjs script, no type declarations
import { runChecks, parseArgs, formatTable, exitCodeFor, DEFAULT_SERVER_URL } from '../../scripts/rollbackRehearsalCheck.mjs';

const SERVER = 'https://server.example.test';
const SHA = 'abcdef0123456789abcdef0123456789abcdef01';

type Reply = { status: number; body?: unknown } | Error;
function fakeFetch(replies: Record<string, Reply>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const path = url.replace(SERVER, '');
    const r = replies[path];
    if (r === undefined) throw new Error(`unexpected ${path}`);
    if (r instanceof Error) throw r;
    return { status: r.status, json: async () => { if (r.body === undefined) throw new Error('no json'); return r.body; } };
  };
  return { impl, calls };
}
const good = (over: Partial<Record<string, Reply>> = {}): Record<string, Reply> => ({
  '/health': { status: 200, body: { ok: true, release: SHA, uptimeSeconds: 120, reviewYield: { liveRooms: 0 } } },
  '/healthz': { status: 200, body: { status: 'ok', db: 'ok' } },
  '/ready': { status: 200, body: { ready: true } },
  ...over,
});

describe('rollbackRehearsalCheck', () => {
  it('sends exactly one GET per path and reports release, uptime and liveRooms', async () => {
    const f = fakeFetch(good());
    const { results, facts } = await runChecks({ serverUrl: SERVER, fetchImpl: f.impl });
    expect(f.calls).toEqual([`${SERVER}/health`, `${SERVER}/healthz`, `${SERVER}/ready`]);
    expect(facts).toEqual({ release: SHA, uptimeSeconds: 120, liveRooms: 0 });
    expect(results.every((r: { status: string }) => r.status === 'PASS')).toBe(true);
    expect(exitCodeFor(results)).toBe(0);
    expect(formatTable(results)).toContain('liveRooms=0');
  });
  it('passes --expect-release on a prefix and fails on a different commit', async () => {
    const ok = await runChecks({ serverUrl: SERVER, expectRelease: SHA.slice(0, 7), fetchImpl: fakeFetch(good()).impl });
    expect(exitCodeFor(ok.results)).toBe(0);
    const bad = await runChecks({ serverUrl: SERVER, expectRelease: '1234567', fetchImpl: fakeFetch(good()).impl });
    expect(exitCodeFor(bad.results)).toBe(1);
    expect(formatTable(bad.results)).toContain('expected 1234567');
  });
  it('--require-quiet fails when rooms are live', async () => {
    const busy = good({ '/health': { status: 200, body: { ok: true, release: SHA, uptimeSeconds: 5, reviewYield: { liveRooms: 3 } } } });
    const { results } = await runChecks({ serverUrl: SERVER, requireQuiet: true, fetchImpl: fakeFetch(busy).impl });
    expect(exitCodeFor(results)).toBe(1);
    expect(formatTable(results)).toContain('liveRooms=3');
  });
  it('fails on a database problem, a not-ready server and a network error', async () => {
    const db = await runChecks({ serverUrl: SERVER, fetchImpl: fakeFetch(good({ '/healthz': { status: 503, body: { status: 'degraded', db: 'down' } } })).impl });
    expect(db.results.find((r: { name: string }) => r.name === '/healthz')?.status).toBe('FAIL');
    const nr = await runChecks({ serverUrl: SERVER, fetchImpl: fakeFetch(good({ '/ready': { status: 503 } })).impl });
    expect(nr.results.find((r: { name: string }) => r.name === '/ready')?.status).toBe('FAIL');
    const net = await runChecks({ serverUrl: SERVER, fetchImpl: fakeFetch(good({ '/health': new Error('boom') })).impl });
    expect(net.results[0].status).toBe('FAIL');
    expect(net.facts.release).toBeUndefined();
  });
  it('fails /health when liveRooms is missing', async () => {
    const { results } = await runChecks({ serverUrl: SERVER, fetchImpl: fakeFetch(good({ '/health': { status: 200, body: { ok: true, release: SHA, uptimeSeconds: 1 } } })).impl });
    expect(results[0].status).toBe('FAIL');
  });
  it('parses arguments and rejects bad ones', () => {
    expect(parseArgs([]).serverUrl).toBe(DEFAULT_SERVER_URL);
    expect(parseArgs(['--server-url', 'https://x.test/', '--expect-release', 'ABCDEF1', '--require-quiet'])).toMatchObject({ serverUrl: 'https://x.test', expectRelease: 'ABCDEF1', requireQuiet: true });
    expect(() => parseArgs(['--expect-release', 'zz'])).toThrow();
    expect(() => parseArgs(['--server-url', 'ftp://x'])).toThrow();
    expect(() => parseArgs(['--nope'])).toThrow();
  });
});
