import type { Page } from '@playwright/test';

/**
 * The match screen's top rail: everything that sits in or just under the HUD row at the top of the board. The rail's job is to keep the
 * status readable, so the rule is geometric: no two of these overlap, and a banner's text is not covered by anything else.
 */
export type RailBox = { name: string; x: number; y: number; w: number; h: number; z: number; text: string; coveredFraction: number; clipped: boolean };
export type RailReading = { viewport: { w: number; h: number }; boxes: RailBox[]; overlaps: Array<{ a: string; b: string; areaPx: number }> };

/** Selector per rail member. Banners and the recovery bar are read by role and class, the others by their HUD classes. */
const MEMBERS: Array<{ name: string; find: () => Element | null }> = [
  { name: 'opponent-score', find: () => document.querySelector('.wl-player-pill:not(.is-you)') },
  { name: 'opponent-rack', find: () => document.querySelector('.wl-tile-rack, .rh-tile-rack') },
  { name: 'open-chip', find: () => document.querySelector('.open-ends-pill') },
  { name: 'turn-pill', find: () => document.querySelector('.wl-turn-label, .rh-hud-turn') },
  { name: 'history-scrubber', find: () => document.querySelector('.rh-scrubber') },
  { name: 'you-score', find: () => document.querySelector('.wl-player-pill.is-you') },
  { name: 'opponent-disconnect-banner', find: () => document.querySelector('.rh-opp-disconnect:not([role="timer"])') },
  { name: 'toast', find: () => document.querySelector('.toast') },
  { name: 'idle-warning', find: () => document.querySelector('.rh-opp-disconnect[role="timer"]') },
  {
    name: 'recovery-bar',
    find: () => {
      const hits = Array.from(document.querySelectorAll<HTMLElement>('div')).filter((d) => /Connection lost|Syncing room/.test(d.textContent ?? '') && getComputedStyle(d).position === 'fixed');
      return hits.sort((p, q) => (p.textContent ?? '').length - (q.textContent ?? '').length)[0] ?? null;
    },
  },
];

export async function readTopRail(page: Page): Promise<RailReading> {
  return page.evaluate((memberSrc) => {
    const members = memberSrc.map((m) => ({ name: m.name, find: new Function(`return (${m.find})()`) as () => Element | null }));
    const boxes: RailBox[] = [];
    for (const m of members) {
      const el = m.find() as HTMLElement | null;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el);
      // elementFromPoint skips pointer-events:none, and the banners have it: lift it for the read, then put it back.
      const touched: Array<[HTMLElement, string]> = [];
      for (const n of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) { touched.push([n, n.style.pointerEvents]); n.style.pointerEvents = 'auto'; }
      let covered = 0; let total = 0;
      for (let ix = 1; ix <= 6; ix += 1) for (let iy = 1; iy <= 3; iy += 1) {
        const px = r.left + (r.width * ix) / 7; const py = r.top + (r.height * iy) / 4;
        if (px < 0 || py < 0 || px > innerWidth || py > innerHeight) continue;
        total += 1;
        const top = document.elementFromPoint(px, py);
        if (!top || !(el.contains(top) || top.contains(el))) covered += 1;
      }
      for (const [n, v] of touched) n.style.pointerEvents = v;
      // text cut off by its own box (overflow hidden or an ellipsis)
      const clipped = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))].some((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible');
      boxes.push({ name: m.name, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), z: Number.parseInt(cs.zIndex, 10) || 0, text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), coveredFraction: total ? +(covered / total).toFixed(2) : 0, clipped });
    }
    const overlaps: RailReading['overlaps'] = [];
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]; const b = boxes[j];
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (w > 1 && h > 1) overlaps.push({ a: a.name, b: b.name, areaPx: Math.round(w * h) });
    }
    return { viewport: { w: innerWidth, h: innerHeight }, boxes, overlaps };
  }, MEMBERS.map((m) => ({ name: m.name, find: m.find.toString() })) as unknown as Array<{ name: string; find: () => Element | null }>);
}
