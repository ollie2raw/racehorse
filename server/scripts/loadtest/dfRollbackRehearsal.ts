/**
 * Daily Fritz ROLLBACK REHEARSAL (local stack only, loopback). Rehearses turning DAILY_FRITZ_TRANSACTIONAL_COMMANDS off and on again with
 * attempts in flight, against the real server and a throwaway database. See docs/ops/daily-fritz-transactional-rollback.md.
 *
 * Phases (the same server code and database all the way; only the environment variable and a restart change, exactly as on Render):
 *   A  flag ON : group F (4 players) finish the set and are ranked; group M (4) stop after 3 hands of game 1; group G (4) stop after game 1 is recorded.
 *   B  flag OFF: restart the server. Every in-flight player tries to carry on (start/resume, next hand, record game); finished players try to start;
 *      a player who never started tries to start; the leaderboard, /today and the result of each are read. Nothing is repaired in this phase.
 *   C  flag ON : restart again. The in-flight players carry on from where they stopped and finish; the leaderboard is read again.
 * The valid run (transcripts) comes from an earlier dfSpike run, which writes df-script-<date>.json (e.g. `dfSpike.ts --players 1 --out <dir>`).
 *
 *   node --import tsx scripts/loadtest/dfRollbackRehearsal.ts --script <dir>/df-script-<date>.json --out <dir>
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION, FRITZ_POLICY_VERSION, GAME_RULES_VERSION, getFritzPolicyContract, type DailyFritzTranscript } from '@racehorse/game-core';
import { DAILY_FRITZ_VERIFICATION_PROTOCOL_VERSION } from '../../src/http/routes/dailyFritzVerificationPolicy';
import { BASE, ServerUnderTest, arg, ensureUsers, preflight, psql, sleep, token, uid, writeResult, gw } from './launchCommon';

type ScriptHand = { handIndex: number; terminal: boolean; transcript: DailyFritzTranscript };
type ScriptGame = { gameNumber: 1 | 2 | 3; hands: ScriptHand[]; playerScore: number; fritzScore: number };
type RunScript = { runDate: string; challengeId: string; games: ScriptGame[] };
const OUT = resolve(arg('out', '.'));
const script = JSON.parse(readFileSync(arg('script', ''), 'utf8')) as RunScript;
const flat = script.games.flatMap((g) => g.hands.map((h) => ({ g, h })));
const fakeIp = (i: number) => `100.64.${(i >> 8) & 255}.${i & 255}`;
const START_BODY = {
  verification_protocol_version: DAILY_FRITZ_VERIFICATION_PROTOCOL_VERSION, game_rules_version: GAME_RULES_VERSION, fritz_policy_version: FRITZ_POLICY_VERSION,
  fritz_policy_contract: getFritzPolicyContract(FRITZ_POLICY_VERSION), state_digest_version: DAILY_FRITZ_AUTHORITY_STATE_DIGEST_VERSION, client_release: 'df-rollback-rehearsal',
};
type Res = { status: number; json: any } | null;
async function call(method: 'GET' | 'POST', path: string, idx: number, body?: unknown): Promise<Res> {
  try {
    const r = await fetch(`${BASE}${path}`, {
      method, signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token(idx)}`, 'cf-connecting-ip': fakeIp(idx), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, json };
  } catch { return null; }
}
const label = (r: Res) => (r ? `${r.status}${r.json?.code ? ` ${r.json.code}` : ''}` : 'no answer');

type P = { idx: number; group: 'F' | 'M' | 'G'; cursor: number; attemptId?: string; matchId?: string; runDate?: string };
async function begin(p: P): Promise<Res> {
  await call('GET', '/api/daily-fritz/today', p.idx);
  const s = await call('POST', '/api/daily-fritz/start', p.idx, START_BODY);
  if (s?.status === 200 && s.json?.attempt_id) { p.attemptId = s.json.attempt_id; p.matchId = s.json.verified_match_id; p.runDate = s.json.run_date; }
  return s;
}
/** Submit the player's next hand; advances the cursor only on success. */
async function submitNext(p: P): Promise<Res> {
  const { g, h } = flat[p.cursor]!;
  const transcript = { ...h.transcript, attemptId: p.attemptId };
  const base = { attempt_id: p.attemptId, verified_match_id: p.matchId, run_date: p.runDate, game_number: g.gameNumber, transcript };
  const r = h.terminal
    ? await call('POST', '/api/daily-fritz/record-game', p.idx, { ...base, player_score: g.playerScore, fritz_score: g.fritzScore, moves_used: g.hands.reduce((n, x) => n + x.transcript.actions.length, 0), hands_played: g.hands.length })
    : await call('POST', '/api/daily-fritz/next-hand', p.idx, { ...base, completed_hand_index: h.handIndex });
  if (r?.status === 200 && !r.json?.unverified) p.cursor += 1;
  return r;
}
const complete = (p: P) => call('POST', '/api/daily-fritz/complete', p.idx, { attempt_id: p.attemptId, verified_match_id: p.matchId, run_date: p.runDate });
const stopAt = { F: flat.length, M: 3, G: script.games[0]!.hands.length } as const;
async function playTo(p: P, upTo: number): Promise<string> {
  while (p.cursor < upTo) { const r = await submitNext(p); if (r?.status !== 200) return `stopped at hand ${p.cursor}: ${label(r)}`; }
  return 'ok';
}
const dbRow = (idx: number) => psql(`select status, coalesce(current_game_number::text,'-'), coalesce(current_hand_index::text,'-'), coalesce(ranking_version::text,'null'), coalesce(challenge_id,'null') from daily_fritz_attempts where user_id='${uid(idx)}' limit 1`);
const board = async (idx: number) => { const r = await call('GET', `/api/daily-fritz/leaderboard/${script.runDate}`, idx); const rows = (r?.json?.leaderboard ?? r?.json?.rows ?? r?.json?.entries ?? []) as Array<{ username?: string; rank?: number }>; return { status: label(r), version: r?.json?.ranking_version ?? null, rows: rows.length, order: rows.map((x) => x.username ?? '?').join(',') }; };

async function main() {
  preflight(16, OUT);
  await ensureUsers(20, 150, 1);
  psql(`truncate daily_fritz_attempt_operations, daily_fritz_attempts, daily_fritz_events, daily_fritz_hand_records, daily_fritz_outbox, daily_fritz_verified_games, daily_fritz_verified_hands, verified_single_player_matches restart identity cascade`);
  await gw('/__stats/reset');
  const players: P[] = [];
  for (let i = 0; i < 4; i += 1) players.push({ idx: 2 + i, group: 'F', cursor: 0 }, { idx: 6 + i, group: 'M', cursor: 0 }, { idx: 10 + i, group: 'G', cursor: 0 });
  const report: Record<string, unknown> = { kind: 'df-rollback-rehearsal', at: new Date().toISOString(), runDate: script.runDate, handsInSet: flat.length };
  const log = (s: string) => console.log(s);
  const mk = (flag: 'true' | 'false', name: string) => new ServerUnderTest(OUT, name, { DAILY_FRITZ_TRANSACTIONAL_COMMANDS: flag, LIVE_SESSION_LOG_ENTRIES: 'true' });

  // ---------- A: flag ON ----------
  let server = mk('true', 'A-on'); await server.start(); await sleep(2000);
  const pilot = await call('POST', '/api/daily-fritz/start', 1, START_BODY); // creates the day's run, as pre-generation does in production
  if (pilot?.status !== 200) throw new Error(`pilot start failed: ${label(pilot)}`);
  for (const p of players) { const s = await begin(p); if (s?.status !== 200) throw new Error(`start failed for ${p.idx}: ${label(s)}`); }
  const A: Record<string, string> = {};
  for (const p of players) A[`${p.group}${p.idx}`] = await playTo(p, stopAt[p.group]);
  for (const p of players.filter((x) => x.group === 'F')) A[`F${p.idx} complete`] = label(await complete(p));
  const boardA = await board(2); const dbA = Object.fromEntries(players.map((p) => [`${p.group}${p.idx}`, dbRow(p.idx)]));
  log(`A (flag on): ${JSON.stringify(A)}\n   leaderboard ${JSON.stringify(boardA)}\n   db (status, game, hand, ranking_version, challenge_id) ${JSON.stringify(dbA)}`);
  await server.stop();

  // ---------- B: flag OFF ----------
  server = mk('false', 'B-off'); const bootB = await server.start(); await sleep(2000);
  const B: Record<string, string> = {};
  for (const p of players) {
    const s = await call('POST', '/api/daily-fritz/start', p.idx, START_BODY);
    B[`${p.group}${p.idx} start/resume`] = label(s);
    if (p.group !== 'F') { const q = { ...p, attemptId: s?.json?.attempt_id ?? p.attemptId, matchId: s?.json?.verified_match_id ?? p.matchId, runDate: s?.json?.run_date ?? p.runDate }; const r = await submitNext(q); B[`${p.group}${p.idx} next hand`] = `${label(r)} ${JSON.stringify(r?.json ?? {}).slice(0, 160)}`; B[`${p.group}${p.idx} start answer`] = JSON.stringify(s?.json ?? {}).slice(0, 200); }
  }
  const fresh = await call('POST', '/api/daily-fritz/start', 18, START_BODY); B['new player (never started) start'] = label(fresh);
  const todayB = await call('GET', '/api/daily-fritz/today', 18); B['/today'] = label(todayB);
  const boardB = await board(2); const dbB = Object.fromEntries([...players.map((p) => [`${p.group}${p.idx}`, dbRow(p.idx)]), ['new18', dbRow(18)]]);
  const readyB = await (await fetch(`${BASE}/ready`)).json().catch(() => null) as any;
  log(`B (flag off, boot ${bootB} ms): ${JSON.stringify(B, null, 1)}\n   leaderboard ${JSON.stringify(boardB)}\n   db ${JSON.stringify(dbB)}\n   ready ${JSON.stringify(readyB)?.slice(0, 600)}`);
  await server.stop();

  // ---------- C: flag ON again ----------
  server = mk('true', 'C-on'); await server.start(); await sleep(2000);
  const C: Record<string, string> = {};
  for (const p of players.filter((x) => x.group !== 'F')) {
    const s = await begin(p); C[`${p.group}${p.idx} resume`] = label(s);
    C[`${p.group}${p.idx} play on`] = await playTo(p, flat.length);
    C[`${p.group}${p.idx} complete`] = label(await complete(p));
  }
  const freshC = await call('POST', '/api/daily-fritz/start', 18, START_BODY); C['player started while off: start'] = label(freshC);
  const boardC = await board(2); const dbC = Object.fromEntries([...players.map((p) => [`${p.group}${p.idx}`, dbRow(p.idx)]), ['new18', dbRow(18)]]);
  log(`C (flag on again): ${JSON.stringify(C, null, 1)}\n   leaderboard ${JSON.stringify(boardC)}\n   db ${JSON.stringify(dbC)}`);
  await server.stop();
  report.phases = { A, B, C }; report.leaderboards = { A: boardA, B: boardB, C: boardC }; report.db = { A: dbA, B: dbB, C: dbC };
  report.readyWhileOff = { status: readyB?.status ?? null, daily_fritz_authority: readyB?.dailyFritzAuthority ?? readyB?.checks ?? null };
  log(`result: ${writeResult(OUT, 'df-rollback-rehearsal.json', report)}`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(`rehearsal failed: ${(e as Error)?.stack ?? e}`); process.exit(1); });
