import { describe, expect, it } from 'vitest';
import {
  PRODUCTION_SERVER_HOSTS, PRODUCTION_SUPABASE_HOSTS, assertServerTarget, assertSupabaseTarget, requestLineLength,
} from '../scripts/loadtest/targetGuard';

const env = (o: Record<string, string>) => o;

describe('loadtest target guard: server target', () => {
  it('allows loopback without any confirmation, http included', () => {
    for (const u of ['http://127.0.0.1:3199', 'http://localhost:3199', 'http://[::1]:3199']) {
      const t = assertServerTarget(u, env({}));
      expect(t.loopback).toBe(true);
    }
  });

  it('refuses a non-loopback host with no confirmation', () => {
    expect(() => assertServerTarget('https://racehorse-staging.onrender.com', env({}))).toThrow(/CHAOS_CONFIRM_THROWAWAY/);
  });

  it('accepts a non-loopback https host only on an EXACT host match', () => {
    const t = assertServerTarget('https://racehorse-staging.onrender.com/', env({ CHAOS_CONFIRM_THROWAWAY: 'racehorse-staging.onrender.com' }));
    expect(t.host).toBe('racehorse-staging.onrender.com');
    expect(t.loopback).toBe(false);
  });

  it('rejects prefix, suffix and substring confirmations', () => {
    const url = 'https://racehorse-staging.onrender.com';
    for (const c of ['racehorse-staging', 'onrender.com', 'racehorse-staging.onrender.com.evil.io', 'x.racehorse-staging.onrender.com', 'racehorse-staging.onrender.co', '', ' racehorse-staging.onrender.com']) {
      expect(() => assertServerTarget(url, env({ CHAOS_CONFIRM_THROWAWAY: c }))).toThrow();
    }
  });

  it('rejects http for a non-loopback host even when confirmed', () => {
    expect(() => assertServerTarget('http://racehorse-staging.onrender.com', env({ CHAOS_CONFIRM_THROWAWAY: 'racehorse-staging.onrender.com' }))).toThrow(/https/);
  });

  it('never accepts a production host, even when "confirmed"', () => {
    for (const h of PRODUCTION_SERVER_HOSTS) {
      expect(() => assertServerTarget(`https://${h}`, env({ CHAOS_CONFIRM_THROWAWAY: h }))).toThrow(/production/);
      expect(() => assertServerTarget(`https://${h}.`, env({ CHAOS_CONFIRM_THROWAWAY: h }))).toThrow(/production/);
      expect(() => assertServerTarget(`https://${h.toUpperCase()}`, env({ CHAOS_CONFIRM_THROWAWAY: h }))).toThrow(/production/);
      expect(() => assertServerTarget(`https://api.${h}`, env({ CHAOS_CONFIRM_THROWAWAY: `api.${h}` }))).toThrow(/production/);
    }
  });

  it('refuses a supabase host as the server target unless it equals the confirmation, and never the production one', () => {
    expect(() => assertServerTarget('https://abc.supabase.co', env({}))).toThrow();
    expect(() => assertServerTarget('https://abc.supabase.co', env({ CHAOS_CONFIRM_THROWAWAY: 'abc.supabase.co' }))).not.toThrow();
    for (const h of PRODUCTION_SUPABASE_HOSTS) {
      expect(() => assertServerTarget(`https://${h}`, env({ CHAOS_CONFIRM_THROWAWAY: h }))).toThrow(/production/);
    }
  });

  it('refuses credentials in the URL and unparseable URLs', () => {
    expect(() => assertServerTarget('https://u:p@racehorse-staging.onrender.com', env({ CHAOS_CONFIRM_THROWAWAY: 'racehorse-staging.onrender.com' }))).toThrow();
    expect(() => assertServerTarget('not a url', env({}))).toThrow();
  });

  it('never puts a secret in an error message', () => {
    try { assertServerTarget('https://x.example.com', env({ CHAOS_CONFIRM_THROWAWAY: 'other.example.com' })); } catch (e) { expect(String(e)).not.toMatch(/other\.example\.com/); }
  });
});

describe('loadtest target guard: supabase target', () => {
  const ok = { CHAOS_CONFIRM_THROWAWAY_SUPABASE: 'throwaway123.supabase.co' };
  it('needs the second confirmation variable to equal the host exactly', () => {
    expect(assertSupabaseTarget('https://throwaway123.supabase.co', env(ok)).host).toBe('throwaway123.supabase.co');
    expect(() => assertSupabaseTarget('https://throwaway123.supabase.co', env({}))).toThrow(/CHAOS_CONFIRM_THROWAWAY_SUPABASE/);
    expect(() => assertSupabaseTarget('https://throwaway123.supabase.co', env({ CHAOS_CONFIRM_THROWAWAY_SUPABASE: 'supabase.co' }))).toThrow();
    expect(() => assertSupabaseTarget('https://throwaway123.supabase.co', env({ CHAOS_CONFIRM_THROWAWAY: 'throwaway123.supabase.co' }))).toThrow();
  });
  it('refuses the production project always', () => {
    for (const h of PRODUCTION_SUPABASE_HOSTS) {
      expect(() => assertSupabaseTarget(`https://${h}`, env({ CHAOS_CONFIRM_THROWAWAY_SUPABASE: h }))).toThrow(/production/);
    }
    expect(() => assertSupabaseTarget('https://fisfadjqllojdzibcdfx.supabase.co/rest/v1', env({ CHAOS_CONFIRM_THROWAWAY_SUPABASE: 'fisfadjqllojdzibcdfx.supabase.co' }))).toThrow(/production/);
  });
  it('refuses http and refuses a key that belongs to the production project', () => {
    expect(() => assertSupabaseTarget('http://throwaway123.supabase.co', env(ok))).toThrow(/https/);
    const jwt = (ref: string) => `h.${Buffer.from(JSON.stringify({ ref })).toString('base64url')}.s`;
    expect(() => assertSupabaseTarget('https://throwaway123.supabase.co', env(ok), [jwt('fisfadjqllojdzibcdfx')])).toThrow(/production/i);
    expect(() => assertSupabaseTarget('https://throwaway123.supabase.co', env(ok), [jwt('throwaway123')])).not.toThrow();
  });
});

describe('requestLineLength', () => {
  it('counts method, path+query and protocol', () => {
    expect(requestLineLength('GET', '/a?b=c')).toBe('GET /a?b=c HTTP/1.1'.length);
  });
});

describe('urlLengthProbe (fake loopback server, no hosted service)', () => {
  it('records status per size and stops at the first non-2xx', async () => {
    const http = await import('node:http');
    const { runProbe } = await import('../scripts/loadtest/urlLengthProbe');
    const seen: string[] = [];
    const srv = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url!.length}`);
      if (req.method !== 'GET') { res.statusCode = 405; res.end(); return; }
      res.statusCode = (req.url ?? '').length > 12_000 ? 414 : 200;
      res.end('[]');
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    try {
      const out = await runProbe(`http://127.0.0.1:${port}`, 'k', [50, 100, 400, 800]);
      expect(out.rows.map((r) => r.status)).toEqual([200, 200, 414]);
      expect(out.firstNon2xx?.ids).toBe(400);
      expect(out.lastOk?.ids).toBe(100);
      expect(out.rows[0]!.requestLineLength).toBeGreaterThan(50 * 36);
      expect(seen.every((s) => s.startsWith('GET '))).toBe(true);
      expect(JSON.stringify(out)).not.toContain('"k"');
    } finally { srv.close(); }
  });
});
