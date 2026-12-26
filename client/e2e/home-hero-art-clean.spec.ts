/**
 * Home hero cards (Daily Fritz, Puzzle Rush): the art is clean and edge to edge. Nothing fades, blurs or glows across the middle of the
 * card between the text column and the art: no mask on the art, no gradient veil on the card or its art box (the art's ::before/::after,
 * the card's ::before/::after, the old scrim layer), no blur filter and no glow shadow on the art, and the art files themselves carry no
 * baked alpha fade at their edges. Signed out, no fixtures. Native sizes open the installed-app shell the way home-puzzle-art-native does.
 */
import { expect, test, type Page } from '@playwright/test';

const WEB = [[1280, 800], [1024, 768], [390, 844]] as const;
const NATIVE = [[844, 390, 47], [956, 440, 59]] as const;

async function seed(page: Page, inset: number | null) {
  await page.addInitScript((i) => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
    if (i === null) return;
    (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
      setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
    } } } };
    const apply = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-left', `${i}px`);
      root.style.setProperty('--rh-safe-right', `${i}px`);
      return true;
    };
    if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
  }, inset);
}

async function check(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto('/');
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play/ })).toBeVisible({ timeout: 20_000 });

  const m = await page.evaluate(async () => {
    const out: Record<string, unknown> = {};
    for (const [key, sel] of [['fritz', '.daily-fritz-card-container'], ['puzzle', '.daily-puzzle-card-container']] as const) {
      const card = document.querySelector(sel) as HTMLElement;
      const art = card.querySelector('.home-card-art') as HTMLElement;
      const cs = getComputedStyle(art);
      const pseudo = (el: Element, p: '::before' | '::after') => {
        const s = getComputedStyle(el, p);
        return { content: s.content, bg: s.backgroundImage, shadow: s.boxShadow, filter: s.filter };
      };
      const url = /url\("?([^")]+)"?\)/.exec(cs.backgroundImage)?.[1] ?? '';
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      const alphaAt = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3];
      const W = canvas.width;
      const H = canvas.height;
      let minEdgeAlpha = 255;
      for (let i = 0; i < 40; i++) {
        const t = (i + 0.5) / 40;
        for (const a of [alphaAt(0, Math.floor(t * H)), alphaAt(W - 1, Math.floor(t * H)), alphaAt(Math.floor(t * W), 0), alphaAt(Math.floor(t * W), H - 1)]) minEdgeAlpha = Math.min(minEdgeAlpha, a);
      }
      out[key] = {
        url,
        mask: cs.maskImage,
        webkitMask: cs.getPropertyValue('-webkit-mask-image'),
        filter: cs.filter,
        artShadow: cs.boxShadow,
        artBg: cs.backgroundImage,
        artBefore: pseudo(art, '::before'),
        artAfter: pseudo(art, '::after'),
        cardBefore: pseudo(card, '::before'),
        cardAfter: pseudo(card, '::after'),
        cardBgImage: getComputedStyle(card).backgroundImage,
        scrims: card.querySelectorAll('.home-card-scrim').length,
        minEdgeAlpha,
      };
    }
    return out as Record<'fritz' | 'puzzle', {
      url: string; mask: string; webkitMask: string; filter: string; artShadow: string; artBg: string; cardBgImage: string; scrims: number; minEdgeAlpha: number;
      artBefore: { content: string; bg: string; shadow: string; filter: string }; artAfter: { content: string; bg: string; shadow: string; filter: string };
      cardBefore: { content: string; bg: string; shadow: string; filter: string }; cardAfter: { content: string; bg: string; shadow: string; filter: string };
    }>;
  });

  for (const key of ['fritz', 'puzzle'] as const) {
    const c = m[key];
    const where = `${key} at ${w}x${h}`;
    expect(c.mask, `${where}: no mask on the art`).toBe('none');
    expect(c.webkitMask === 'none' || c.webkitMask === '', `${where}: no -webkit-mask on the art`).toBe(true);
    expect(c.filter, `${where}: no blur on the art`).not.toContain('blur');
    expect(c.artShadow, `${where}: no glow shadow on the art`).toBe('none');
    expect(c.artBg, `${where}: the art paints the image, not a gradient`).not.toContain('gradient');
    expect(c.cardBgImage, `${where}: the card surface is flat`).toBe('none');
    expect(c.scrims, `${where}: no scrim layer in the hero card`).toBe(0);
    for (const [name, p] of [['art ::before', c.artBefore], ['art ::after', c.artAfter], ['card ::before', c.cardBefore], ['card ::after', c.cardAfter]] as const) {
      expect(p.bg, `${where}: ${name} has no gradient`).not.toContain('gradient');
      expect(p.filter, `${where}: ${name} has no blur`).not.toContain('blur');
      expect(p.shadow, `${where}: ${name} has no glow`).toBe('none');
    }
    expect(c.minEdgeAlpha, `${where}: ${c.url} is opaque on all four edges (no baked fade)`).toBe(255);
  }

  // The rendered art box is the bare image: painting it with every possible fade layer force-disabled changes no pixel. (Content independent:
  // an edge column of real art can legitimately differ from the columns inside it, an overlay cannot be told apart from art by brightness.)
  const clips = await page.evaluate(() => Array.from(document.querySelectorAll('.daily-fritz-card-container .home-card-art, .daily-puzzle-card-container .home-card-art')).map((el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.ceil(r.left) + 3, y: Math.ceil(r.top) + 3, width: Math.floor(r.width) - 6, height: Math.floor(r.height) - 6 };
  }));
  const asIs = await Promise.all(clips.map((clip) => page.screenshot({ clip })));
  await page.addStyleTag({
    content: `.home-card-art { mask-image: none !important; -webkit-mask-image: none !important; }
      .home-card-art::before, .home-card-art::after, .daily-fritz-card-container::before, .daily-fritz-card-container::after, .daily-puzzle-card-container::before, .daily-puzzle-card-container::after, .home-card-scrim { display: none !important; }`,
  });
  const bare = await Promise.all(clips.map((clip) => page.screenshot({ clip })));
  for (let i = 0; i < clips.length; i++) {
    const diff = await page.evaluate(async ([a, b]) => {
      const load = async (b64: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d') as CanvasRenderingContext2D;
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height).data;
      };
      const [da, db] = [await load(a), await load(b)];
      let sum = 0;
      let max = 0;
      for (let k = 0; k < da.length; k++) {
        if (k % 4 === 3) continue;
        const d = Math.abs(da[k] - db[k]);
        sum += d;
        max = Math.max(max, d);
      }
      return { mean: sum / ((da.length / 4) * 3), max };
    }, [asIs[i].toString('base64'), bare[i].toString('base64')]);
    expect(diff.mean, `art box ${i === 0 ? 'fritz' : 'puzzle'} at ${w}x${h}: mean pixel change when every fade layer is disabled`).toBeLessThan(0.5);
    expect(diff.max, `art box ${i === 0 ? 'fritz' : 'puzzle'} at ${w}x${h}: max pixel change when every fade layer is disabled`).toBeLessThan(8);
  }
}

for (const [w, h] of WEB) {
  test(`web ${w}x${h}: the hero art is clean and edge to edge`, async ({ page }) => {
    await seed(page, null);
    await check(page, w, h);
  });
}

for (const [w, h, inset] of NATIVE) {
  test(`native ${w}x${h}: the hero art is clean and edge to edge`, async ({ page }) => {
    await seed(page, inset);
    await check(page, w, h);
  });
}
