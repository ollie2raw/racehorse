import type { Page } from '@playwright/test';

/**
 * A layout audit for one screen, read from the real DOM: which pieces of visible text and which controls cannot be seen or read.
 *
 *   overlaps: two text-bearing elements or controls whose VISIBLE parts overlap (overprinted labels, a note running into a field)
 *   clipped:  text or a control cut by an ancestor with overflow hidden or clip, or text truncated with an ellipsis
 *   outside:  a control that is not inside the viewport at rest (a primary button that is half off-screen)
 *   scroll:   a control that is only reachable by scrolling an inner panel (informational; a primary action should not need it)
 *
 * "Visible part" means the element's box intersected with the clip box of every ancestor whose overflow is not visible, and with the viewport.
 * Decorative art (img, svg, canvas, aria-hidden, pointer-events none without text) is not text-bearing and is ignored.
 */
export type AuditItem = { desc: string; text: string; rect: [number, number, number, number] };
export type AuditOverlap = { a: AuditItem; b: AuditItem; areaPx: number };
export type LayoutAudit = {
  viewport: { w: number; h: number };
  overlaps: AuditOverlap[];
  clipped: Array<AuditItem & { why: string; visibleFraction: number }>;
  outside: Array<AuditItem & { why: string }>;
  scroll: AuditItem[];
};

export async function auditLayout(page: Page, rootSelector = 'body'): Promise<LayoutAudit> {
  return page.evaluate((rootSel) => {
    type Item = { el: HTMLElement; desc: string; text: string; vis: DOMRect | null; full: DOMRect; clippedBy: string | null; scrollerOnly: boolean; control: boolean };
    const root = document.querySelector(rootSel) ?? document.body;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof (el as HTMLElement).className === 'string' && (el as HTMLElement).className ? `.${(el as HTMLElement).className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
    const isControl = (el: HTMLElement) => /^(BUTTON|INPUT|SELECT|TEXTAREA|A)$/.test(el.tagName) || el.getAttribute('role') === 'button' || el.getAttribute('role') === 'tab';
    const hasOwnText = (el: HTMLElement) => Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0);
    const hidden = (el: HTMLElement) => {
      for (let e: HTMLElement | null = el; e && e !== document.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return true; // aria-hidden is not 'invisible': the app-only copy a player reads is aria-hidden
        // Visually-hidden copy kept for screen readers (1x1, clipped): not on screen, so not part of what a player can see or read.
        if (/^inset\(50%\)/.test(cs.clipPath) || (cs.overflow !== 'visible' && e.getBoundingClientRect().width <= 2 && e.getBoundingClientRect().height <= 2)) return true;
      }
      return false;
    };
    const inter = (a: DOMRect | { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) => {
      const l = Math.max(a.left, b.left); const t = Math.max(a.top, b.top); const r = Math.min(a.right, b.right); const bt = Math.min(a.bottom, b.bottom);
      return r > l && bt > t ? { left: l, top: t, right: r, bottom: bt } : null;
    };

    const items: Item[] = [];
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
      if (/^(IMG|SVG|CANVAS|PATH|STYLE|SCRIPT|SOURCE|VIDEO|BR)$/i.test(el.tagName)) continue;
      const control = isControl(el);
      if (!control && !hasOwnText(el)) continue;
      if (hidden(el)) continue;
      // The ink, not the box: a title with padding reserved for a neighbouring chip does not overlap that chip. Controls keep their box (it is the tap target).
      let full = el.getBoundingClientRect();
      if (!control) {
        const range = document.createRange();
        let l = Infinity; let t = Infinity; let r = -Infinity; let b = -Infinity;
        for (const n of Array.from(el.childNodes)) {
          if (n.nodeType !== Node.TEXT_NODE || !(n.textContent ?? '').trim()) continue;
          range.selectNodeContents(n);
          for (const q of Array.from(range.getClientRects())) { if (q.width < 0.5 || q.height < 0.5) continue; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); }
        }
        if (r > l && b > t) full = new DOMRect(l, t, r - l, b - t);
      }
      if (full.width < 1 || full.height < 1) continue;
      let vis: { left: number; top: number; right: number; bottom: number } | null = { left: full.left, top: full.top, right: full.right, bottom: full.bottom };
      let clippedBy: string | null = null; let scrollerOnly = false;
      for (let a: HTMLElement | null = el.parentElement; a && vis; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const clipX = cs.overflowX !== 'visible'; const clipY = cs.overflowY !== 'visible';
        if (!clipX && !clipY) continue;
        const ar = a.getBoundingClientRect();
        const box = { left: clipX ? ar.left : -1e9, right: clipX ? ar.right : 1e9, top: clipY ? ar.top : -1e9, bottom: clipY ? ar.bottom : 1e9 };
        const before = vis;
        const next = inter(vis, box);
        const scrollable = (clipY && /(auto|scroll)/.test(cs.overflowY)) || (clipX && /(auto|scroll)/.test(cs.overflowX));
        // this ancestor cut something off only if it shrank what was still visible after the ancestors below it
        if (!next || next.right - next.left < before.right - before.left - 1 || next.bottom - next.top < before.bottom - before.top - 1) {
          if (scrollable) scrollerOnly = true; else clippedBy = clippedBy ?? describe(a);
        }
        vis = next;
      }
      const text = (control && el instanceof HTMLInputElement ? (el.placeholder || el.value || el.getAttribute('aria-label') || '') : (el.textContent ?? '')).replace(/\s+/g, ' ').trim().slice(0, 60);
      items.push({ el, desc: describe(el), text, vis: vis ? (new DOMRect(vis.left, vis.top, vis.right - vis.left, vis.bottom - vis.top)) : null, full, clippedBy, scrollerOnly, control });
    }

    const rectOf = (r: DOMRect): [number, number, number, number] => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
    const asItem = (i: Item) => ({ desc: i.desc, text: i.text, rect: rectOf(i.full) });

    const overlaps: Array<{ a: ReturnType<typeof asItem>; b: ReturnType<typeof asItem>; areaPx: number }> = [];
    const visible = items.filter((i) => i.vis && i.vis.width > 1 && i.vis.height > 1);
    for (let x = 0; x < visible.length; x += 1) for (let y = x + 1; y < visible.length; y += 1) {
      const a = visible[x]; const b = visible[y];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const i = inter(a.vis as DOMRect, b.vis as DOMRect);
      if (!i) continue;
      const w = i.right - i.left; const h = i.bottom - i.top;
      if (w > 2 && h > 2) overlaps.push({ a: asItem(a), b: asItem(b), areaPx: Math.round(w * h) });
    }

    const clipped: Array<ReturnType<typeof asItem> & { why: string; visibleFraction: number }> = [];
    const outside: Array<ReturnType<typeof asItem> & { why: string }> = [];
    const scroll: Array<ReturnType<typeof asItem>> = [];
    for (const i of items) {
      const area = i.full.width * i.full.height;
      const visArea = i.vis ? i.vis.width * i.vis.height : 0;
      const frac = area ? visArea / area : 1;
      const csT = getComputedStyle(i.el);
      if (!i.control && csT.getPropertyValue('-webkit-line-clamp') !== 'none' && csT.getPropertyValue('-webkit-line-clamp') !== '' && i.el.scrollHeight > i.el.clientHeight + 1) {
        clipped.push({ ...asItem(i), why: `cut by a ${csT.getPropertyValue('-webkit-line-clamp')}-line clamp`, visibleFraction: +(i.el.clientHeight / i.el.scrollHeight).toFixed(2) });
      }
      // Less than 2px lost in either direction is the difference between a glyph's advance and its box, not cut-off copy.
      const lostW = i.vis ? i.full.width - i.vis.width : i.full.width; const lostH = i.vis ? i.full.height - i.vis.height : i.full.height;
      if (i.clippedBy && frac < 0.97 && (lostW >= 2 || lostH >= 2)) clipped.push({ ...asItem(i), why: `cut by ${i.clippedBy}`, visibleFraction: +frac.toFixed(2) });
      else if (!i.control && i.el.scrollWidth > i.el.clientWidth + 1 && /ellipsis/.test(getComputedStyle(i.el).textOverflow) && getComputedStyle(i.el).overflowX !== 'visible') clipped.push({ ...asItem(i), why: 'truncated with an ellipsis', visibleFraction: 1 });
      if (i.scrollerOnly) scroll.push(asItem(i));
      if (i.control && !i.scrollerOnly && !i.clippedBy) {
        const f = i.full;
        if (f.left < -0.5 || f.top < -0.5 || f.right > vw + 0.5 || f.bottom > vh + 0.5) outside.push({ ...asItem(i), why: `outside the ${vw}x${vh} viewport` });
      }
    }
    // Text cut with an ellipsis by a CSS rule on a container (the paragraph, not the inline span that holds the words).
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
      const cs = getComputedStyle(el);
      if (!/ellipsis/.test(cs.textOverflow) || cs.overflowX === 'visible' || el.scrollWidth <= el.clientWidth + 1) continue;
      if (hidden(el)) continue;
      const words = items.filter((i) => el.contains(i.el)).map((i) => i.text).join(' ').trim();
      if (!words) continue;
      const r = el.getBoundingClientRect();
      if (clipped.some((c) => c.why === 'truncated with an ellipsis' && c.text === words.slice(0, 60))) continue;
      clipped.push({ desc: describe(el), text: words.slice(0, 60), rect: rectOf(r), why: 'truncated with an ellipsis', visibleFraction: +(el.clientWidth / el.scrollWidth).toFixed(2) });
    }
    return { viewport: { w: vw, h: vh }, overlaps, clipped, outside, scroll } as unknown as LayoutAudit;
  }, rootSelector);
}

export function summarise(a: LayoutAudit): string[] {
  const out: string[] = [];
  for (const o of a.overlaps) out.push(`OVERLAP ${o.a.desc} "${o.a.text}" x ${o.b.desc} "${o.b.text}" (${o.areaPx}px²)`);
  for (const c of a.clipped) out.push(`CLIPPED ${c.desc} "${c.text}" ${c.why} (${Math.round(c.visibleFraction * 100)}% visible)`);
  for (const o of a.outside) out.push(`OUTSIDE ${o.desc} "${o.text}" ${o.why} [${o.rect.join(',')}]`);
  return out;
}
