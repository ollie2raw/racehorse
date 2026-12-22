/**
 * Synthetic accounts on the THROWAWAY Supabase project for hosted mode: created through the admin API, signed in with the anon key, tokens
 * held in memory only, deleted at the end. Nothing here prints or writes a key, a password or a token.
 */
import { randomBytes } from 'node:crypto';
import { HOSTED } from './hostedEnv';

export type HostedUser = { id: string; email: string; token: string };
export const hostedUsers: HostedUser[] = [];
const created: Array<{ id: string; password: string; email: string }> = [];
const runTag = randomBytes(3).toString('hex');

function cfg() { if (!HOSTED) throw new Error('not in hosted mode'); return HOSTED; }

async function api(method: string, path: string, key: string, body?: unknown, extra: Record<string, string> = {}): Promise<any> {
  const h = cfg();
  const r = await fetch(`${h.supabase.url}${path}`, {
    method, signal: AbortSignal.timeout(30_000),
    headers: { apikey: key, authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extra },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} failed: HTTP ${r.status}`); // never echo the body (could contain account data)
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

async function pool<T>(items: T[], size: number, f: (x: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const i = next++; await f(items[i]!, i); } }));
}

/** Creates `n` accounts (+ a profile row each, rating around 1500) and signs each in. Indexes 1..n of uid()/token() map onto them. */
export async function seedHostedUsers(n: number, ratingSd: number, rand: () => number): Promise<void> {
  const h = cfg();
  if (hostedUsers.length >= n) return;
  const todo = Array.from({ length: n - hostedUsers.length }, (_, k) => hostedUsers.length + k + 1);
  const slots: HostedUser[] = [];
  await pool(todo, 8, async (i) => {
    const email = `lt-${runTag}-${i}@loadtest.invalid`;
    const password = randomBytes(18).toString('base64url');
    const u = await api('POST', '/auth/v1/admin/users', h.serviceKey, { email, password, email_confirm: true });
    created.push({ id: u.id as string, password, email });
    const s = await api('POST', '/auth/v1/token?grant_type=password', h.anonKey, { email, password });
    slots[i - 1 - hostedUsers.length] = { id: u.id as string, email, token: s.access_token as string };
  });
  hostedUsers.push(...slots);
  const rows = slots.map((u, k) => {
    const g = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    return { id: u.id, username: `loadplayer_${runTag}_${hostedUsers.length - slots.length + k + 1}`, glicko_rating: Math.max(400, Math.round(1500 + g * ratingSd)) };
  });
  for (let i = 0; i < rows.length; i += 100) {
    await api('POST', '/rest/v1/profiles?on_conflict=id', h.serviceKey, rows.slice(i, i + 100), { prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  console.log(`hosted: ${hostedUsers.length} synthetic accounts ready on ${h.supabase.host} (tokens in memory only)`);
}

/** Deletes the accounts this run created (profile rows in chunks of 50 ids, then each auth user). Safe to call twice. Never throws. */
export async function cleanupHostedUsers(): Promise<void> {
  if (!HOSTED || HOSTED.keepUsers || created.length === 0) { if (HOSTED?.keepUsers && created.length) console.log(`hosted: --keep-users, ${created.length} accounts left on ${HOSTED.supabase.host}; delete the whole throwaway project when finished`); return; }
  const h = HOSTED;
  const mine = created.splice(0, created.length);
  let failed = 0;
  try {
    for (let i = 0; i < mine.length; i += 50) {
      const ids = mine.slice(i, i + 50).map((u) => u.id).join(',');
      try { await api('DELETE', `/rest/v1/profiles?id=in.(${ids})`, h.serviceKey, undefined, { prefer: 'return=minimal' }); } catch { failed += 1; }
    }
    await pool(mine, 8, async (u) => { try { await api('DELETE', `/auth/v1/admin/users/${u.id}`, h.serviceKey); } catch { failed += 1; } });
  } finally {
    hostedUsers.length = 0;
    console.log(`hosted: synthetic accounts deleted${failed ? ` (${failed} deletions failed: deleting the throwaway project removes the rest)` : ''}`);
  }
}
process.once('SIGINT', () => { void cleanupHostedUsers().finally(() => process.exit(130)); });
process.once('SIGTERM', () => { void cleanupHostedUsers().finally(() => process.exit(143)); });
