/**
 * CSS cascade layers pilot (docs/ops/css-layers-pilot.md). One surface, the StatValue primitive, lives in the `rh-components` layer.
 *
 * The risk of a layer is that layered rules lose to EVERY unlayered rule, whatever the specificity, so an unlayered legacy rule that used to lose by
 * specificity or order would start winning. This spec proves the pilot changed no computed value: it measures every element of the surface in the
 * real stylesheets (layered), then rebuilds the very same cascade with the layer wrapper removed in place (what the page was before the pilot) and
 * measures again. Any difference in any computed property fails.
 *
 * The second test is the harness's own proof: it plants an unlayered rule that the layered cascade now lets win but the flat one does not, and
 * requires the diff to be reported.
 *
 * Needs no game server. Run against a dev server of this checkout:
 *   PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://localhost:<port> npx playwright test e2e/css-layers-pilot.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';

const LAYER_ORDER = ['rh-tokens', 'rh-base', 'rh-components', 'rh-screens', 'rh-native', 'rh-overrides'];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  // Stylesheets that are lazy in the real app, loaded the same way the app loads them (a CSS import), so every sheet that targets the surface is present.
  await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p);
    await load('/src/components/primitives/StatValue.css');
    await load('/src/components/SeriesStrip.css');
    await load('/src/styles/dossierRecord.css');
  });
});

/** Mounts every StatValue variant in every context that has a rule for it, plus the bare and app contexts, and returns computed styles per element. */
async function measure(page: Page, flat: boolean, plant: boolean) {
  return page.evaluate(
    async ({ flat, plant }) => {
      const cleanup: Array<() => void> = [];

      if (plant) {
        // Same specificity as `.rh-stat__label`, planted unlayered at the head: beats the layered rule, loses to the flat one that comes later.
        const style = document.createElement('style');
        style.textContent = '.rh-stat__label { letter-spacing: 7px; }';
        document.head.prepend(style);
        cleanup.push(() => style.remove());
      }

      if (flat) {
        const flatten = (rules: CSSRuleList): string =>
          Array.from(rules)
            .map((rule) => {
              if (rule instanceof CSSLayerBlockRule) return flatten(rule.cssRules);
              if (rule instanceof CSSLayerStatementRule) return '';
              if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) {
                if (Array.from(rule.cssRules).some((r) => r instanceof CSSLayerBlockRule || r instanceof CSSLayerStatementRule)) {
                  throw new Error('a layer nested in a grouping rule is not supported by this harness');
                }
              }
              return rule.cssText;
            })
            .join('\n');
        const now = Array.from(document.styleSheets);
        for (const sheet of now) {
          const owner = sheet.ownerNode as HTMLElement | null;
          if (!owner) throw new Error('a stylesheet has no owner node');
          const rules = sheet.cssRules; // throws for unreadable sheets: that is a failure, not a skip
          const el = document.createElement('style');
          el.textContent = flatten(rules);
          if (sheet.media.mediaText) el.media = sheet.media.mediaText;
          owner.after(el);
          sheet.disabled = true;
          cleanup.push(() => {
            sheet.disabled = false;
            el.remove();
          });
        }
      }

      const host = document.createElement('div');
      host.setAttribute('data-layers-pilot', '');
      host.style.cssText = 'position:fixed;left:0;top:0;width:900px;';
      const contexts: Array<[string, string]> = [
        ['bare', '%'],
        ['app', '<div class="app">%</div>'],
        ['series', '<div class="rh-series"><div class="rh-series__score">%</div></div>'],
        ['native-series', '<div class="rh-native"><div class="rh-series"><div class="rh-series__score">%</div></div></div>'],
        ['native', '<div class="rh-native">%</div>'],
        ['stats-page', '<div class="rh-stats-page"><main class="rh-stats">%</main></div>'],
      ];
      const variants = ['', 'rh-stat--sm', 'rh-stat--lg', 'rh-stat--inline', 'rh-stat--sm rh-stat--inline'];
      const stat = (v: string) =>
        `<div class="rh-stat ${v}"><span class="rh-stat__value">7</span><span class="rh-stat__label">Label</span></div>` +
        `<div class="rh-stat ${v}"><span class="rh-stat__value" style="color:rgb(1, 2, 3)">7</span></div>`;
      host.innerHTML = contexts.map(([name, tpl]) => `<section data-ctx="${name}">${tpl.replace('%', variants.map(stat).join(''))}</section>`).join('');
      document.body.append(host);
      cleanup.push(() => host.remove());

      // Text widths depend on the web fonts: lay out, wait for every font the fixture needs, then read.
      const raf = () => new Promise((r) => requestAnimationFrame(() => r(null)));
      for (let i = 0; i < 3; i++) {
        host.getBoundingClientRect();
        await document.fonts.ready;
        await raf();
      }

      const out: Record<string, Record<string, string>> = {};
      host.querySelectorAll('section').forEach((section) => {
        const ctx = section.getAttribute('data-ctx');
        section.querySelectorAll('.rh-stat, .rh-stat__value, .rh-stat__label').forEach((el, i) => {
          const cs = getComputedStyle(el);
          const props: Record<string, string> = {};
          for (let k = 0; k < cs.length; k++) props[cs[k]] = cs.getPropertyValue(cs[k]);
          out[`${ctx}#${i}:${el.className}`] = props;
        });
      });
      cleanup.reverse().forEach((fn) => fn());
      return out;
    },
    { flat, plant },
  );
}

function diff(a: Record<string, Record<string, string>>, b: Record<string, Record<string, string>>) {
  const out: string[] = [];
  for (const key of Object.keys(a)) {
    for (const prop of Object.keys(a[key])) {
      if (a[key][prop] !== b[key]?.[prop]) out.push(`${key} ${prop}: layered=${a[key][prop]} flat=${b[key]?.[prop]}`);
    }
  }
  return out;
}

test('the pilot surface is in the rh-components layer and the order is declared once, first', async ({ page }) => {
  const info = await page.evaluate(() => {
    const statements: string[][] = [];
    const blocks: Array<{ name: string; selectors: string[] }> = [];
    // The only sheet allowed before the order statement is the inline critical style of index.html (a <style> with no source file).
    let firstRuleIsLayerStatement = false;
    let seenStatement = false;
    for (const sheet of Array.from(document.styleSheets)) {
      const owner = sheet.ownerNode as HTMLElement;
      const isInlineHtmlStyle = !sheet.href && !owner.getAttribute('data-vite-dev-id');
      for (const rule of Array.from(sheet.cssRules)) {
        if (!seenStatement && !isInlineHtmlStyle) {
          firstRuleIsLayerStatement = rule instanceof CSSLayerStatementRule;
          seenStatement = true;
        }
        if (rule instanceof CSSLayerStatementRule) statements.push(Array.from(rule.nameList));
        if (rule instanceof CSSLayerBlockRule) {
          blocks.push({ name: rule.name, selectors: Array.from(rule.cssRules).map((r) => (r as CSSStyleRule).selectorText ?? '') });
        }
      }
    }
    return { statements, blocks, firstRuleIsLayerStatement };
  });
  expect(info.firstRuleIsLayerStatement).toBe(true);
  expect(info.statements).toEqual([LAYER_ORDER]);
  const components = info.blocks.filter((b) => b.name === 'rh-components');
  expect(components.length).toBeGreaterThan(0);
  expect(components.flatMap((b) => b.selectors)).toContain('.rh-stat__value');
  // Only the pilot surface is layered.
  expect(info.blocks.flatMap((b) => b.selectors).every((s) => s.startsWith('.rh-stat'))).toBe(true);
});

test('layering the pilot surface changes no computed style of any element of it', async ({ page }) => {
  const layered = await measure(page, false, false);
  const flat = await measure(page, true, false);
  expect(Object.keys(layered).length).toBeGreaterThan(100);
  expect(diff(layered, flat)).toEqual([]);
});

test('the harness reports a layered rule that now loses to an unlayered one', async ({ page }) => {
  const layered = await measure(page, false, true);
  const flat = await measure(page, true, true);
  const diffs = diff(layered, flat);
  expect(diffs.length).toBeGreaterThan(0);
  expect(diffs.some((d) => d.includes('rh-stat__label letter-spacing'))).toBe(true);
});
