/** In-page DOM audit. Pure function of the document, serialised into the page by Playwright (no imports allowed inside). */
export type Finding = { rule: string; sel: string; detail: string };

export function domAudit(): Finding[] {
  const out: Finding[] = [];
  const push = (rule: string, el: Element, detail = '') => out.push({ rule, sel: describe(el), detail });
  function describe(el: Element): string {
    const cls = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}`;
  }
  const visible = (el: Element) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const inert = (el: Element) => !!el.closest('[inert],[aria-hidden="true"]');
  const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

  function name(el: Element): string {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) return lb.split(/\s+/).map((id) => { const t = document.getElementById(id); return t ? text(t) : ''; }).join(' ').trim();
    const al = el.getAttribute('aria-label');
    if (al && al.trim()) return al.trim();
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length) return Array.from(labels).map(text).join(' ');
      if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type)) return el.value;
    }
    const imgs = Array.from(el.querySelectorAll('img[alt],svg[aria-label],[role="img"][aria-label]'));
    const own = Array.from(el.childNodes).length ? text(el) : '';
    // Visible text, minus aria-hidden subtrees.
    const clone = el.cloneNode(true) as Element;
    clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    const t = text(clone);
    if (t) return t;
    if (imgs.length) return imgs.map((i) => i.getAttribute('alt') ?? i.getAttribute('aria-label') ?? '').join(' ').trim();
    void own;
    return (el.getAttribute('title') ?? '').trim();
  }

  const FOCUSABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,[tabindex],[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="switch"],[role="menuitem"]';
  const interactive = Array.from(document.querySelectorAll(FOCUSABLE)).filter((el) => visible(el) && !(el as HTMLButtonElement).disabled);

  for (const el of interactive) {
    if (el.getAttribute('tabindex') === '-1' && !el.matches('button,a[href],input,select,textarea,[role]')) continue;
    if (!inert(el) && !name(el)) push('no-accessible-name', el, `role=${el.getAttribute('role') ?? el.tagName.toLowerCase()}`);
    const ti = el.getAttribute('tabindex');
    if (ti && Number(ti) > 0) push('tabindex-positive', el, `tabindex=${ti}`);
    if (!inert(el)) {
      const r = el.getBoundingClientRect();
      const isText = el instanceof HTMLInputElement && ['text', 'email', 'password', 'search'].includes(el.type);
      const isInlineLink = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
      if (!isInlineLink && (r.width < 43.5 || r.height < 43.5) && !isText) push('target-under-44', el, `${Math.round(r.width)}x${Math.round(r.height)} "${name(el).slice(0, 24)}"`);
    }
  }
  // aria-hidden containing focusables
  for (const hidden of Array.from(document.querySelectorAll('[aria-hidden="true"]'))) {
    const f = Array.from(hidden.querySelectorAll(FOCUSABLE)).concat(hidden.matches(FOCUSABLE) ? [hidden] : [])
      .filter((x) => !(x as HTMLButtonElement).disabled && x.getAttribute('tabindex') !== '-1' && !x.closest('[inert]'));
    if (f.length) push('aria-hidden-focusable', hidden, `${f.length} focusable inside, first ${describe(f[0])}`);
  }
  // images
  for (const img of Array.from(document.querySelectorAll('img'))) if (visible(img) && !img.hasAttribute('alt') && img.getAttribute('role') !== 'presentation') push('img-no-alt', img);
  for (const svg of Array.from(document.querySelectorAll('svg[role="img"]'))) if (visible(svg) && !name(svg)) push('svg-img-no-name', svg);
  // duplicate ids
  const seen = new Map<string, number>();
  for (const el of Array.from(document.querySelectorAll('[id]'))) seen.set(el.id, (seen.get(el.id) ?? 0) + 1);
  for (const [id, n] of seen) if (n > 1) out.push({ rule: 'duplicate-id', sel: `#${id}`, detail: `${n} elements` });
  // aria refs that dangle
  for (const el of Array.from(document.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls]'))) {
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      const v = el.getAttribute(attr);
      if (v) for (const id of v.split(/\s+/)) if (!document.getElementById(id)) push('aria-ref-dangling', el, `${attr}=${id}`);
    }
  }
  // headings
  const heads = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')).filter((h) => visible(h) && !inert(h));
  const levels = heads.map((h) => (h.getAttribute('role') === 'heading' ? Number(h.getAttribute('aria-level') ?? 2) : Number(h.tagName[1])));
  if (!levels.includes(1)) out.push({ rule: 'heading-no-h1', sel: 'document', detail: `levels ${levels.join(',')}` });
  if (levels.filter((l) => l === 1).length > 1) out.push({ rule: 'heading-multiple-h1', sel: 'document', detail: `levels ${levels.join(',')}` });
  levels.forEach((l, i) => { if (i > 0 && l > levels[i - 1] + 1) push('heading-skip', heads[i], `h${levels[i - 1]} -> h${l} "${text(heads[i]).slice(0, 30)}"`); });
  // landmarks
  const mains = Array.from(document.querySelectorAll('main,[role="main"]')).filter(visible);
  if (mains.length !== 1) out.push({ rule: 'landmark-main-count', sel: 'document', detail: `${mains.length} main` });
  const navs = Array.from(document.querySelectorAll('nav,[role="navigation"]')).filter(visible);
  if (navs.length > 1) for (const n of navs) if (!n.getAttribute('aria-label') && !n.getAttribute('aria-labelledby')) push('landmark-nav-unlabelled', n, `${navs.length} navs`);
  // dialogs
  for (const d of Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open]')).filter(visible)) {
    if (!name(d)) push('dialog-no-name', d);
    if (d.getAttribute('aria-modal') !== 'true' && d.tagName !== 'DIALOG') push('dialog-no-aria-modal', d);
  }
  // form controls without labels (placeholder alone does not count)
  for (const c of Array.from(document.querySelectorAll('input:not([type="hidden"]),select,textarea')).filter((x) => visible(x) && !inert(x))) {
    if (!name(c)) push('control-no-label', c, `type=${(c as HTMLInputElement).type}`);
  }
  // Contrast
  const parse = (c: string): [number, number, number, number] | null => {
    const m = c.match(/rgba?\(([^)]+)\)/) ?? c.match(/color\(srgb ([^)]+)\)/);
    if (!m) return null;
    const p = m[1].replace('/', ' ').split(/[ ,]+/).filter(Boolean).map(Number);
    if (c.startsWith('color(')) return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1];
    return [p[0], p[1], p[2], p[3] ?? 1];
  };
  const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a: number[], b: number[]) => { const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); };
  const over = (top: number[], a: number, bottom: number[]) => [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a));
  function backdrop(el: Element): { rgb: number[]; flag: string } {
    const chain: Element[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) chain.push(n);
    let flag = '';
    let base = [4, 7, 12]; // --bg-obsidian
    const layers: Array<[number[], number]> = [];
    for (const n of chain) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== 'none') flag = 'image-backdrop';
      const c = parse(s.backgroundColor);
      if (c && c[3] > 0) { layers.push([[c[0], c[1], c[2]], c[3]]); if (c[3] >= 1) break; }
    }
    let rgb = base;
    for (const [c, a] of layers.reverse()) rgb = over(c, a, rgb);
    return { rgb, flag };
  }
  const seenText = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = (n.textContent ?? '').trim();
    const el = n.parentElement;
    if (!t || !el || !visible(el) || inert(el) || el.closest('script,style,noscript')) continue;
    const s = getComputedStyle(el);
    const fg = parse(s.color);
    if (!fg) continue;
    const { rgb, flag } = backdrop(el);
    const op = Number(s.opacity) * (() => { let o = 1; for (let p = el.parentElement; p; p = p.parentElement) o *= Number(getComputedStyle(p).opacity); return o; })();
    const a = fg[3] * Math.min(1, op);
    const eff = over([fg[0], fg[1], fg[2]], a, rgb);
    const r = ratio(eff, rgb);
    const px = parseFloat(s.fontSize);
    const bold = Number(s.fontWeight) >= 700;
    const large = px >= 24 || (px >= 18.66 && bold);
    const need = large ? 3 : 4.5;
    const key = `${describe(el)}|${t.slice(0, 20)}`;
    if (r < need && !seenText.has(key)) {
      seenText.add(key);
      out.push({ rule: flag ? 'contrast-low-over-image(verify)' : 'contrast-low', sel: describe(el), detail: `${r.toFixed(2)}:1 need ${need} (${px}px) "${t.slice(0, 28)}"` });
    }
  }
  return out;
}

/** Infinite or long animations still running; call under reducedMotion: 'reduce'. */
export function motionAudit(): Finding[] {
  const out: Finding[] = [];
  for (const a of document.getAnimations()) {
    const t = a.effect?.getComputedTiming();
    const target = (a.effect as KeyframeEffect | null)?.target as Element | null;
    if (!target || a.playState !== 'running') continue;
    const infinite = t?.iterations === Infinity;
    if (infinite || (typeof t?.duration === 'number' && t.duration > 1000)) {
      const cls = (target.getAttribute('class') ?? '').split(/\s+/).slice(0, 2).join('.');
      out.push({ rule: infinite ? 'reduced-motion-infinite-animation' : 'reduced-motion-long-animation', sel: `${target.tagName.toLowerCase()}.${cls}`, detail: `${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'anim'} ${t?.duration}ms` });
    }
  }
  return out;
}
