#!/usr/bin/env node
/**
 * Match-feel harness: input feedback, ack, opponent-move and bot-reply latency, plus long tasks and slow frames by phase.
 *
 *   node scripts/perf/matchFeel.mjs --mode bot|mp --base http://localhost:5401 --profile native|portrait|desktop \
 *        --net none|4g|3gfast --cpu 4 --moves 20 --out run.json
 *
 * The client must be a production build whose VITE_SERVER_URL points at the latency proxy (see docs/audits/match-feel-2026-12-23.md,
 * "How to re-run"). Network profile: CDP Network.emulateNetworkConditions for HTTP, plus the proxy delay for the socket (Chrome does not
 * shape WebSocket frames). --proxy <controlPort> is not needed: the proxy is started here in-process on --listen (default 3001) -> --target (3101).
 */
import fs from 'node:fs';
import { chromium, devices } from '@playwright/test';
import { startLatencyProxy } from './latencyProxy.mjs';

const args = Object.fromEntries(process.argv.slice(2).flatMap((a, i, all) => (a.startsWith('--') ? [[a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]]] : [])));
const MODE = args.mode ?? 'bot';
const BASE = args.base ?? 'http://localhost:5401';
const PROFILE = args.profile ?? 'native';
const NET = args.net ?? 'none';
const CPU = Number(args.cpu ?? 1);
const MOVES = Number(args.moves ?? 20);
const FULL = Boolean(args.full);
const TIER = args.tier ?? 'Rookie';
const OUT = args.out ?? `matchfeel-${MODE}-${PROFILE}-${NET}-${CPU}x.json`;
// 4g: 60 ms RTT-ish each way 30; 3g-fast: DevTools/Lighthouse "mobile" 150 ms RTT, 1.6 Mbps down / 750 kbps up.
const NETS = {
  none: null,
  '4g': { latency: 40, downloadThroughput: (12 * 1024 * 1024) / 8, uploadThroughput: (6 * 1024 * 1024) / 8, oneWay: 20 },
  '3gfast': { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8, oneWay: 75 },
};
const net = NETS[NET];
const PROFILES = {
  native: devices['iPhone 14 landscape'],
  portrait: devices['iPhone 14'],
  desktop: { viewport: { width: 1440, height: 900 } },
};

const COLLECTOR = `(() => {
  const M = (window.__mf = { ev: [], lt: [], fr: [], loaf: [], phase: [] });
  const epoch = () => performance.timeOrigin + performance.now();
  const afterPaint = (cb) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => cb(performance.now()); c.port2.postMessage(0); });
  const mark = (k, x) => { const t0 = performance.now(); M.ev.push({ k, t: t0, ...x, ...(x && x.paint ? {} : {}) }); return M.ev[M.ev.length - 1]; };
  const markPainted = (k, x) => { const e = mark(k, x); afterPaint((tp) => { e.paint = tp; }); };
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => M.lt.push({ s: e.startTime, d: e.duration }))).observe({ type: 'longtask', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => M.loaf.push({ s: e.startTime, d: e.duration, block: e.blockingDuration, styleLayout: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : null, scripts: (e.scripts || []).map((s) => ({ src: (s.sourceURL || '').split('/').pop(), fn: s.sourceFunctionName, d: Math.round(s.duration), forced: Math.round(s.forcedStyleAndLayoutDuration || 0) })) }))).observe({ type: 'long-animation-frame', buffered: true }); } catch {}
  const HAND = '.hand-area .domino-tile:not(.board-tile), .wl-hand-area .domino-tile:not(.board-tile)';
  addEventListener('pointerdown', (e) => {
    const t = e.target && e.target.closest ? e.target : null; if (!t) return;
    if (t.closest('.placement-zone')) M.ev.push({ k: 'tapZone', t: e.timeStamp, n: 0 });
    else if (t.closest('.hand-area .domino-tile, .wl-hand-area .domino-tile')) M.ev.push({ k: 'tapTile', t: e.timeStamp });
    else if (t.closest('[class*="boneyard"]')) M.ev.push({ k: 'tapDraw', t: e.timeStamp });
  }, true);
  let last = performance.now();
  let st = { sel: 0, zone: 0, board: 0, hand: 0, turn: '', score: '', draw: false, result: false };
  const tick = (ts) => {
    const dt = ts - last; last = ts; if (dt > 32) M.fr.push({ t: ts, dt });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const scan = () => {
    const sel = document.querySelectorAll('.hand-area .domino-tile.selected, .wl-hand-area .domino-tile.selected').length;
    const zone = document.querySelectorAll('.placement-zone.active').length;
    const board = document.querySelectorAll('.board-tile-wrapper, .domino-tile.board-tile').length;
    const hand = document.querySelectorAll(HAND).length;
    const turn = (document.querySelector('.rh-hud-turn, .wl-turn-label')?.textContent || '').trim();
    const score = Array.from(document.querySelectorAll('[class*="score"]')).map((n) => n.textContent).join('|').slice(0, 200);
    const draw = !!document.querySelector('[class*="pre-game-draw"]');
    const result = !!document.querySelector('[role="dialog"][aria-label$="Fritz result" i], [role="dialog"][aria-label*="match result" i]');
    if (sel > st.sel) markPainted('selVisible');
    if (zone > 0 && st.zone === 0) markPainted('zoneVisible');
    if (board !== st.board) markPainted('board', { c: board, prev: st.board });
    if (hand !== st.hand) markPainted('hand', { c: hand, prev: st.hand });
    if (turn !== st.turn) markPainted('turn', { text: turn.slice(0, 40) });
    if (score !== st.score) markPainted('score');
    if (draw !== st.draw) mark(draw ? 'dealStart' : 'dealEnd');
    if (result && !st.result) markPainted('result');
    st = { sel, zone, board, hand, turn, score, draw, result };
  };
  new MutationObserver(scan).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  M.epoch = () => performance.timeOrigin;
})();`;

async function session(browser, seed) {
  const context = await browser.newContext(PROFILES[PROFILE]);
  await context.addInitScript((s) => { localStorage.setItem('hasSeenWelcome', '1'); localStorage.setItem('mp_debug', '1'); for (const [k, v] of Object.entries(s || {})) localStorage.setItem(k, v); }, seed);
  await context.addInitScript(COLLECTOR);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  const errors = []; const mpPerf = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') errors.push(t.slice(0, 200));
    if (t.startsWith('[mp-perf] ack') || t.startsWith('[mp-perf] state:update')) mpPerf.push(t.slice(0, 220) + ' ' + JSON.stringify(m.args().length));
  });
  // the console args carry the objects; capture them structurally
  page.on('console', async (m) => {
    const t = m.text();
    if (!t.startsWith('[mp-perf]')) return;
    try { const v = await m.args()[1]?.jsonValue(); mpPerf.push({ k: t.split(' ')[1], v }); } catch {}
  });
  return { context, page, cdp, errors, mpPerf };
}

async function applyNet(s) {
  if (!net) return;
  await s.cdp.send('Network.enable');
  await s.cdp.send('Network.emulateNetworkConditions', { offline: false, latency: net.latency, downloadThroughput: net.downloadThroughput, uploadThroughput: net.uploadThroughput });
}

const touch = PROFILE !== 'desktop';
const act = (loc) => (touch ? loc.tap({ force: true, timeout: 4000 }) : loc.click({ force: true, timeout: 4000 })).catch(() => {});

async function preDraw(page) {
  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  const hand = page.locator('.hand-area:not(.pre-game-draw-hand-dock) .domino-tile, .wl-hand-area:not(.pre-game-draw-hand-dock) .domino-tile').first();
  for (let i = 0; i < 40; i++) {
    if (await hand.isVisible().catch(() => false)) return;
    if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 4000, force: true }).catch(() => {});
    await page.waitForTimeout(700);
  }
}

async function step(page) {
  const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile), .wl-hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
  const zone = page.locator('.placement-zone.active').first();
  const boneyard = page.locator('[class*="boneyard"]').first();
  if ((await playable.count().catch(() => 0)) > 0) {
    await act(playable);
    if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) await act(zone);
    return 'play';
  }
  if (await boneyard.isVisible().catch(() => false)) { await act(boneyard); return 'draw'; }
  return 'idle';
}

const finished = async (page) =>
  (await page.locator('[role="dialog"][aria-label$="Fritz result" i], [role="dialog"][aria-label*="match result" i]').first().isVisible().catch(() => false));

async function play(sessions) {
  const t0 = Date.now(); let plays = 0; let lastProg = ''; let lastAt = Date.now();
  while (Date.now() - t0 < Number(args.budgetMs ?? 600000)) {
    for (const s of sessions) {
      if (await finished(s.page)) return { reason: 'result', plays };
      const handOver = s.page.getByTestId('hand-over-modal');
      if (await handOver.isVisible().catch(() => false)) { await s.page.waitForTimeout(1200); continue; }
      const r = await step(s.page);
      if (r === 'play') plays++;
    }
    if (!FULL && plays >= MOVES) return { reason: 'moves', plays };
    await sessions[0].page.waitForTimeout(touch ? 500 : 400);
    const prog = await sessions[0].page.evaluate(() => `${document.querySelectorAll('.board-tile-wrapper, .domino-tile.board-tile').length}|${document.querySelector('.rh-hud-turn')?.textContent ?? ''}`).catch(() => lastProg);
    if (prog !== lastProg) { lastProg = prog; lastAt = Date.now(); } else if (Date.now() - lastAt > 90000) { await sessions[0].page.screenshot({ path: OUT + '.wedged.png' }).catch(() => {}); return { reason: 'wedged:' + prog, plays }; }
  }
  return { reason: 'budget', plays };
}

const collect = async (s) => ({ ...(await s.page.evaluate(() => ({ ...window.__mf, epoch: performance.timeOrigin }))), errors: s.errors, mpPerf: s.mpPerf });

const proxy = args.listen ? await startLatencyProxy({ listenPort: Number(args.listen), targetPort: Number(args.target ?? 3101), oneWayDelayMs: net?.oneWay ?? 0 }) : null;
const browser = await chromium.launch();
const result = { mode: MODE, profile: PROFILE, net: NET, cpu: CPU, base: BASE, at: new Date().toISOString() };
try {
  if (MODE === 'bot') {
    const s = await session(browser, {});
    await applyNet(s);
    await s.page.goto(BASE + '/solo/fritz');
    await s.page.locator('.pvf-tier-name', { hasText: TIER }).filter({ visible: true }).first().click();
    const start = s.page.getByText('Start Match', { exact: false }).first();
    await start.waitFor({ state: 'visible', timeout: 30000 });
    await start.click();
    await s.page.locator('.bot-match-screen, .game-screen').first().waitFor({ timeout: 60000 });
    await preDraw(s.page);
    result.outcome = await play([s]);
    await s.page.waitForTimeout(1500);
    result.sessions = [{ role: 'solo', ...(await collect(s)) }];
  } else {
    const mk = (r) => ({ racehorse_guest_identity_v1: `guest_mf_${r}_${Date.now()}`, racehorse_guest_display_name_v1: `Guest ${r === 'a' ? '1111' : '2222'}` });
    const host = await session(browser, mk('a')); const guest = await session(browser, mk('b'));
    for (const s of [host, guest]) { await applyNet(s); await s.page.goto(BASE + '/multiplayer'); await s.page.waitForFunction(() => /\b[1-9]\d*\s+online/i.test(document.querySelector('.mp-topbar__status-text')?.textContent ?? ''), null, { timeout: 90000 }); }
    const pickPrivate = async (p) => { const t = p.getByRole('tab', { name: /Private/i }); if (await t.isVisible().catch(() => false)) await t.click(); else await p.getByRole('button', { name: /^Private$/i }).click(); };
    await pickPrivate(host.page);
    await host.page.getByRole('tab', { name: /Create lobby/i }).click();
    await host.page.locator('.pml-panel-footer').getByRole('button', { name: /^Create lobby/i }).click();
    const codeEl = host.page.locator('.pml-roomcode-bar-code'); await codeEl.waitFor({ timeout: 30000 });
    const code = (await codeEl.innerText()).trim().toUpperCase();
    await pickPrivate(guest.page);
    await guest.page.getByRole('tab', { name: /Join lobby/i }).click();
    await guest.page.getByPlaceholder('ROOM CODE').fill(code);
    await guest.page.locator('.claude-mode-join-box').getByRole('button', { name: /^Join$/i }).click();
    await guest.page.locator('.pml-roomcode-bar-code').waitFor({ timeout: 30000 });
    const startBtn = host.page.getByRole('button', { name: /Start Match/i });
    await startBtn.waitFor({ timeout: 60000 });
    for (let i = 0; i < 120 && !(await startBtn.isEnabled().catch(() => false)); i++) await host.page.waitForTimeout(500);
    if (!(await startBtn.isEnabled().catch(() => false))) { await host.page.screenshot({ path: OUT + '.host.png' }); await guest.page.screenshot({ path: OUT + '.guest.png' }); throw new Error('Start Match never enabled'); }
    await startBtn.click();
    await Promise.all([host, guest].map((s) => s.page.locator('.game-screen').waitFor({ timeout: 60000 })));
    await Promise.all([host, guest].map((s) => preDraw(s.page)));
    result.outcome = await play([host, guest]);
    await host.page.waitForTimeout(1500);
    result.sessions = [{ role: 'host', ...(await collect(host)) }, { role: 'guest', ...(await collect(guest)) }];
  }
} finally {
  fs.writeFileSync(OUT, JSON.stringify(result));
  await browser.close();
  proxy?.close();
}
console.log(`wrote ${OUT}: ${JSON.stringify(result.outcome)}`);
