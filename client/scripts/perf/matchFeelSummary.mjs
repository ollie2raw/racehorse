#!/usr/bin/env node
/** Summarise matchFeel.mjs runs: node scripts/perf/matchFeelSummary.mjs run1.json [run2.json ...] -> markdown rows. */
import fs from 'node:fs';

const pct = (v, p) => { const a = v.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return null; return a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]; };
const cell = (v) => (v.length ? `${Math.round(pct(v, 50))} / ${Math.round(pct(v, 95))} (n=${v.length})` : 'n/a');
const first = (arr, pred) => arr.find(pred);
const painted = (e) => (e.paint ?? e.t);

/** Latencies for one session, all in ms. */
export function sessionMetrics(s) {
  const ev = s.ev.slice().sort((a, b) => a.t - b.t);
  const out = { select: [], zone: [], playStart: [], turn: [], botReply: [] };
  const taps = ev.filter((e) => e.k === 'tapTile');
  for (const tap of taps) {
    const sel = first(ev, (e) => e.k === 'selVisible' && e.t >= tap.t && e.t - tap.t < 2000);
    if (sel) out.select.push(painted(sel) - tap.t);
    const zone = first(ev, (e) => e.k === 'zoneVisible' && e.t >= tap.t && e.t - tap.t < 2000);
    if (zone) out.zone.push(painted(zone) - tap.t);
  }
  const zoneTaps = ev.filter((e) => e.k === 'tapZone');
  for (const tz of zoneTaps) {
    const b = first(ev, (e) => e.k === 'board' && e.c > e.prev && e.t >= tz.t && e.t - tz.t < 5000);
    if (b) {
      out.playStart.push(painted(b) - tz.t);
      const turn = first(ev, (e) => e.k === 'turn' && e.t >= tz.t && e.t - tz.t < 8000);
      if (turn) out.turn.push(painted(turn) - tz.t);
      const reply = first(ev, (e) => e.k === 'board' && e.c > e.prev && e.t > b.t + 50 && e.t - b.t < 20000);
      if (reply) out.botReply.push(painted(reply) - painted(b));
    }
  }
  return out;
}

/** Opponent move appearing: own tapZone (epoch) to the other session's next board increase (epoch). */
export function opponentMoves(a, b) {
  const res = [];
  const ea = (e) => a.epoch + e.t; const eb = (e) => b.epoch + painted(e);
  for (const tz of a.ev.filter((e) => e.k === 'tapZone')) {
    const nb = b.ev.find((e) => e.k === 'board' && e.c > e.prev && b.epoch + e.t >= ea(tz) - 5);
    if (nb && eb(nb) - ea(tz) < 5000) res.push(eb(nb) - ea(tz));
  }
  return res;
}

export function ackMetrics(s) {
  const ack = []; const state = [];
  for (const m of s.mpPerf) {
    if (typeof m !== 'object' || !m.v) continue;
    if (m.k === 'ack' && Number.isFinite(m.v.msFromEmit)) ack.push(m.v.msFromEmit);
    if (m.k === 'state:update' && Number.isFinite(m.v.msFromEmit)) state.push(m.v.msFromEmit);
  }
  return { ack, state };
}

/** Long tasks and slow frames per phase window. */
export function jank(s) {
  const ev = s.ev;
  const win = (name, from, to) => ({ name, from, to });
  const windows = [];
  const ds = ev.find((e) => e.k === 'dealStart'); const de = ev.find((e) => e.k === 'dealEnd');
  if (ds && de) windows.push(win('deal (pre-game draw)', ds.t, de.t + 500));
  for (const e of ev.filter((x) => x.k === 'tapDraw')) windows.push(win('draw', e.t, e.t + 1800));
  for (const e of ev.filter((x) => x.k === 'tapZone')) windows.push(win('tile play', e.t, e.t + 700));
  const sc = ev.filter((x) => x.k === 'score');
  for (const e of sc) windows.push(win('score change', e.t - 100, e.t + 1200));
  const r = ev.find((x) => x.k === 'result');
  if (r) windows.push(win('match over', r.t - 300, r.t + 2500));
  const rows = {};
  for (const w of windows) {
    const row = (rows[w.name] ??= { windows: 0, ms: 0, longTasks: [], slowFrames: [] });
    row.windows++; row.ms += w.to - w.from;
    for (const l of s.lt) if (l.s < w.to && l.s + l.d > w.from) row.longTasks.push(l.d);
    for (const f of s.fr) if (f.t >= w.from && f.t <= w.to) row.slowFrames.push(f.dt);
  }
  const total = { longTasks: s.lt.map((l) => l.d), slowFrames: s.fr.map((f) => f.dt) };
  return { rows, total };
}

if (process.argv[1] && process.argv[1].endsWith('matchFeelSummary.mjs')) {
  for (const file of process.argv.slice(2)) {
    const run = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log(`\n### ${run.mode} ${run.profile} net=${run.net} cpu=${run.cpu}x  (${JSON.stringify(run.outcome)})`);
    const own = run.sessions[0];
    const m = sessionMetrics(own);
    console.log(`| metric (p50 / p95 ms) | value |\n|---|---|`);
    console.log(`| tile select highlight | ${cell(m.select)} |`);
    console.log(`| drop zone visible | ${cell(m.zone)} |`);
    console.log(`| tile play: tap to tile on board | ${cell(m.playStart)} |`);
    console.log(`| turn indicator change after own play | ${cell(m.turn)} |`);
    console.log(`| ${run.mode === 'bot' ? 'bot reply (includes deliberate pacing)' : 'opponent reply, same seat measure'} | ${cell(m.botReply)} |`);
    if (run.mode === 'mp') {
      const [h, g] = run.sessions;
      console.log(`| opponent move appearing (host tap -> guest board) | ${cell(opponentMoves(h, g))} |`);
      console.log(`| opponent move appearing (guest tap -> host board) | ${cell(opponentMoves(g, h))} |`);
      for (const s of run.sessions) { const a = ackMetrics(s); console.log(`| ${s.role} action ack (emit -> ack) | ${cell(a.ack)} |`); console.log(`| ${s.role} emit -> state:update | ${cell(a.state)} |`); }
    }
    for (const s of run.sessions) {
      const j = jank(s);
      console.log(`\nJank, ${s.role}: total long tasks ${j.total.longTasks.length} (max ${Math.round(Math.max(0, ...j.total.longTasks))} ms), frames >32 ms ${j.total.slowFrames.length} (max ${Math.round(Math.max(0, ...j.total.slowFrames))} ms); page errors ${s.errors.length}`);
      console.log(`| phase | windows | long tasks >50 ms (n, max) | frames >32 ms (n, max) |\n|---|---|---|---|`);
      for (const [name, r] of Object.entries(j.rows)) console.log(`| ${name} | ${r.windows} | ${r.longTasks.length}, ${Math.round(Math.max(0, ...r.longTasks))} | ${r.slowFrames.length}, ${Math.round(Math.max(0, ...r.slowFrames))} |`);
    }
  }
}
