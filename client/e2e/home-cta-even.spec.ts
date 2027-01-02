/**
 * Owner ruling (2027-01-01): the Daily Fritz and Puzzle Rush buttons on Home are always exactly even (size, corners, type, chevron and
 * baseline) in every state; only solid versus quiet and the label differ. The titles line up, and the Puzzle Rush line is one line.
 * HOME_CTA_SHOTS=<dir> also writes the screenshots for the four review states.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

type Body = Record<string, unknown>;
type Fixture = { apiResponses: Array<{ path: string; body: Body }> };
const read = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/mobile/${name}`, import.meta.url), 'utf8')) as Fixture;
const bodyOf = (fixture: Fixture, path: string) => fixture.apiResponses.find((response) => response.path === path)!.body;

const BASE = read('base.v1.json');
const DONE = read('states/home-completed.v1.json');
const FRITZ_NEW = bodyOf(BASE, '/api/daily-fritz/today');
const FRITZ_DONE = bodyOf(DONE, '/api/daily-fritz/today');
const SUMMARY_DONE = bodyOf(DONE, '/api/home/daily-summary') as Body & { today: string; week: Body[] };
const BOTH_DONE = {
  ...SUMMARY_DONE,
  todayComplete: true,
  puzzleScoreToday: 1840,
  week: SUMMARY_DONE.week.map((day) => (day.isToday ? { ...day, puzzleCompleted: true } : day)),
};

const FRITZ = '.daily-fritz-card-container';
const PUZZLE = '.daily-puzzle-card-container';
const SHOT_STATES = ['nothing-played', 'fritz-done', 'both-done', 'signed-out'];

type State = {
  fixture: 'home/not-played' | 'home/completed' | null;
  fritz?: Body | 'error' | 'never';
  summary?: Body | 'never';
  ready: (page: Page) => Promise<void>;
};

const button = (card: string, name: RegExp) => async (page: Page) => {
  await expect(page.locator(`${card} .home-card-action`)).toHaveText(name, { timeout: 20_000 });
};

const STATES: Record<string, State> = {
  'nothing-played': { fixture: 'home/not-played', ready: button(FRITZ, /^Play/) },
  'fritz-done': { fixture: 'home/completed', ready: button(FRITZ, /^View Results/) },
  'both-done': { fixture: 'home/completed', summary: BOTH_DONE, ready: button(PUZZLE, /^View Results/) },
  'fritz-unranked': {
    fixture: 'home/completed',
    fritz: { ...FRITZ_DONE, rank: null, verification_status: 'pending_verification', result: { ...(FRITZ_DONE.result as Body), won: false, verification_status: 'pending_verification' }, set_result: { ...(FRITZ_DONE.set_result as Body), setWinner: 'fritz' } },
    ready: button(FRITZ, /^View Results/),
  },
  'in-progress': { fixture: 'home/not-played', fritz: { ...FRITZ_NEW, attempt_status: 'started', next_action: 'resume_game', current_game_number: 2 }, ready: button(FRITZ, /^Continue/) },
  locked: { fixture: 'home/not-played', fritz: { ...FRITZ_NEW, next_action: 'locked' }, ready: button(FRITZ, /^View Daily Fritz/) },
  unavailable: {
    fixture: 'home/not-played',
    fritz: 'error',
    summary: { ...(bodyOf(BASE, '/api/home/daily-summary')), warning: 'completion_history_unavailable' },
    ready: button(FRITZ, /^Open Daily Fritz/),
  },
  loading: {
    fixture: 'home/not-played',
    fritz: 'never',
    summary: 'never',
    ready: async (page) => { await expect(page.locator(`${FRITZ} .home-card-status`)).toHaveText(/Checking today/, { timeout: 20_000 }); },
  },
  'signed-out': { fixture: null, ready: async (page) => { await expect(page.locator('.rh-guided-entry')).toBeVisible({ timeout: 20_000 }); } },
};

const DESKTOP = [[1440, 900], [1280, 800], [1024, 768]] as const;
const PHONES = [[932, 430], [852, 393], [667, 375]] as const;

async function answer(page: Page, path: string, response: Body | 'error' | 'never') {
  await page.route(`**${path}*`, (route: Route) => {
    if (response === 'never') return;
    return route.fulfill(response === 'error' ? { status: 500, json: { error: 'down' } } : { json: response });
  });
}

async function open(page: Page, state: State, native: boolean) {
  if (native) {
    await page.addInitScript(() => {
      (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
        setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
      } } } };
    });
  }
  if (state.fixture) await installMobileFixture(page, state.fixture);
  else await answer(page, '/api/home/daily-summary', { ...(bodyOf(BASE, '/api/home/daily-summary')), currentStreakCount: 0 });
  // Registered after the fixture, so these answers win.
  if (state.fritz) await answer(page, '/api/daily-fritz/today', state.fritz);
  if (state.summary) await answer(page, '/api/home/daily-summary', state.summary);
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
    window.localStorage.setItem('rh_welcome_step_done_v1:e2e-mobile-user', '1');
  });
  await page.goto('/');
  await state.ready(page);
}

async function size(page: Page, width: number, height: number, native: boolean) {
  await page.setViewportSize({ width, height });
  if (native) {
    await page.evaluate((notch) => {
      const root = document.documentElement;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-bottom', notch ? '21px' : '0px');
      root.style.setProperty('--rh-safe-left', notch ? '59px' : '0px');
      root.style.setProperty('--rh-safe-right', notch ? '59px' : '0px');
    }, width > 667);
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

/** Everything the ruling compares, plus whether each card's visible pieces sit inside it in reading order. */
const measure = (page: Page) => page.evaluate(([fritz, puzzle]) => [fritz, puzzle].map((selector) => {
  const card = document.querySelector<HTMLElement>(selector)!;
  const box = card.getBoundingClientRect();
  const action = card.querySelector<HTMLElement>('.home-card-action')!;
  const actionBox = action.getBoundingClientRect();
  const label = action.querySelector<HTMLElement>(':scope > span:first-child')!;
  const chevron = action.querySelector<HTMLElement>(':scope > span:last-child')!;
  const range = document.createRange();
  range.selectNodeContents(label);
  const labelRects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
  const arrow = chevron.getBoundingClientRect();
  const style = getComputedStyle(action);
  const shown = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2 && getComputedStyle(el).visibility !== 'hidden';
  };
  const description = card.querySelector<HTMLElement>('.home-card-description')!;
  let line: { lines: number; right: number; top: number; clipped: boolean; text: string } | null = null;
  if (shown(description)) {
    range.selectNodeContents(description);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
    line = {
      lines: new Set(rects.map((rect) => Math.round(rect.top))).size,
      right: (range.getBoundingClientRect().right - box.left) / box.width,
      top: rects[0].top - box.top,
      clipped: description.scrollWidth > description.clientWidth + 1 || description.scrollHeight > description.clientHeight + 2,
      text: description.textContent ?? '',
    };
  }
  let bottom = box.top;
  const misplaced = Array.from(card.querySelectorAll<HTMLElement>('h2, .home-card-description, .home-card-status, .home-daily-result-line, .home-daily-result-summary, .home-card-action'))
    .filter(shown)
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
    .filter((el) => {
      const rect = el.getBoundingClientRect();
      const bad = rect.top < bottom - 1 || rect.bottom > box.bottom + 0.5 || rect.right > box.right + 0.5;
      bottom = rect.bottom;
      return bad;
    })
    .map((el) => el.className || el.tagName);
  return {
    geometry: {
      left: actionBox.left - box.left,
      top: actionBox.top - box.top,
      width: actionBox.width,
      height: actionBox.height,
      'title top': card.querySelector('h2')!.getBoundingClientRect().top - box.top,
      'label baseline': labelRects[0].bottom - actionBox.top,
      'label left': labelRects[0].left - actionBox.left,
      'chevron inset': actionBox.right - arrow.right,
      'chevron middle': arrow.top + arrow.height / 2 - actionBox.top,
    },
    type: [style.borderRadius, style.fontFamily, style.fontSize, style.fontWeight, style.letterSpacing, style.textTransform, style.borderTopWidth].join(' | '),
    labelLines: new Set(labelRects.map((rect) => Math.round(rect.top))).size,
    labelFits: Math.max(...labelRects.map((rect) => rect.right)) <= arrow.left - 2,
    line,
    misplaced,
  };
}), [FRITZ, PUZZLE]);

for (const [name, state] of Object.entries(STATES)) {
  for (const native of [false, true]) {
    test(`${name}: both daily buttons are even (${native ? 'app' : 'web'})`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: native ? 932 : 1440, height: native ? 430 : 900 });
      await open(page, state, native);
      const problems: string[] = [];
      for (const [width, height] of native ? PHONES : [...DESKTOP, ...PHONES]) {
        await size(page, width, height, native);
        const at = `${width}x${height}`;
        const shots = process.env.HOME_CTA_SHOTS;
        if (shots && SHOT_STATES.includes(name)) {
          await page.screenshot({ path: `${shots}/${name}-${native ? 'app' : 'web'}-${at}.png`, animations: 'disabled' });
        }
        const [left, right] = await measure(page);
        for (const key of Object.keys(left.geometry) as Array<keyof typeof left.geometry>) {
          // The Fritz and Puzzle cards stack on narrow desktop windows only; side by side, each measure is the same in both.
          if (Math.abs(left.geometry[key] - right.geometry[key]) > 1) problems.push(`${at} ${key}: ${left.geometry[key].toFixed(1)} vs ${right.geometry[key].toFixed(1)}`);
        }
        if (left.type !== right.type) problems.push(`${at} type: ${left.type} vs ${right.type}`);
        for (const [card, of] of [['Fritz', left], ['Puzzle', right]] as const) {
          if (of.labelLines !== 1 || !of.labelFits) problems.push(`${at} ${card} label does not fit on one line`);
          if (of.misplaced.length) problems.push(`${at} ${card} outside its place: ${of.misplaced.join(', ')}`);
        }
        const line = right.line;
        if (line && left.line && Math.abs(line.top - left.line.top) > 1) problems.push(`${at} copy top: ${left.line.top.toFixed(1)} vs ${line.top.toFixed(1)}`);
        if (line && (line.lines !== 1 || line.clipped || line.right > 0.97)) problems.push(`${at} Puzzle line: ${line.lines} lines, clipped ${line.clipped}, ends at ${line.right.toFixed(2)}`);
        if (line && name !== 'both-done' && line.text !== 'Beat the clock. Solve as many as you can.') problems.push(`${at} Puzzle copy: ${line.text}`);
      }
      expect(problems).toEqual([]);
    });
  }
}
