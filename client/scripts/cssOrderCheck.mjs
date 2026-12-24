/**
 * The built eager stylesheet must keep the order the browser would have evaluated the CSS imports in.
 *
 * Vite emits a chunk's CSS in an order that follows how Rollup arranged its modules, and the entry's own CSS after an imported chunk's. Splitting the
 * entry into app-core/vendor-core (vite.config.ts) put the order at risk once; the equal-specificity rules of one global file could silently start
 * beating another's. This walks the source from src/main.tsx in ES evaluation order (dependencies first, source order), takes the first rule of every
 * stylesheet it meets as an anchor (selector plus its first property), and requires those anchors to appear in the built CSS in that same order.
 * An anchor the minifier rewrote beyond recognition is skipped, but too many skipped anchors fail the check (it would be blind).
 *
 * If it fails after a deliberate change: the order in dist is now different from the module order. Fix the import order or the chunking so the two agree;
 * do not edit the check.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const EXTS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx', '.js'];
export const MIN_ANCHOR_SHARE = 0.8;

function resolveRelative(from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  for (const e of EXTS) {
    const p = base + e;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

/** Static import specifiers of one module, in source order (`import type` and inline-type-only clauses are skipped). */
export function staticSpecifiers(text) {
  const out = [];
  const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;'"]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
  for (let m = re.exec(text.replace(/\/\*[\s\S]*?\*\//g, '')); m; m = re.exec(text)) {
    if (m[2]) continue;
    if (m[1] === 'export' && !m[3]) continue;
    out.push(m[4]);
  }
  return out;
}

/** Every stylesheet the entry reaches statically, in evaluation order (a module's imports run before its own body). */
export function execOrderedCssFiles(entry) {
  const seen = new Set();
  const css = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file.endsWith('.css')) { css.push(file); return; }
    if (!/\.(tsx?|js)$/.test(file)) return;
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;'"]*?\bfrom\s*)?['"]([^'"]+)['"]/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m[2]) continue;
      if (m[1] === 'export' && !m[3]) continue;
      const clause = (m[3] ?? '').trim();
      if (/^\{\s*(type\s+[\w$]+(\s+as\s+[\w$]+)?\s*,?\s*)+\}\s*from$/.test(clause)) continue;
      const target = resolveRelative(file, m[4]);
      if (target) visit(target);
    }
  };
  visit(entry);
  return css;
}

const norm = (sel) => sel.toLowerCase().replace(/\s*([>+~,])\s*/g, '$1').replace(/\s+/g, ' ').replace(/["']/g, '').trim();

/** Top-level non-at-rules of a stylesheet as [{ sel, prop }] in order (sel = first selector of the list, prop = first declaration's property). */
export function topLevelRules(cssText) {
  const css = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let depth = 0;
  let start = 0;
  let open = -1;
  for (let i = 0; i < css.length; i += 1) {
    const c = css[i];
    if (c === '{') { if (depth === 0) open = i; depth += 1; }
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) {
        const head = css.slice(start, open).trim();
        if (head && !head.startsWith('@')) {
          const first = head.split(',')[0];
          const body = css.slice(open + 1, i);
          out.push({ sel: norm(first), prop: (body.split(':')[0] ?? '').trim().toLowerCase() });
        }
        start = i + 1;
      }
    } else if (c === ';' && depth === 0) start = i + 1;
  }
  return out;
}

/** `{ order: problems[], checked, skipped }`: anchors (first rule of each source file) must appear in the built CSS in evaluation order. */
export function findCssOrderProblems(orderedSourceCss, builtCss) {
  const built = topLevelRules(builtCss).map((r) => `${r.sel}{${r.prop}`);
  const problems = [];
  let cursor = -1;
  let checked = 0;
  let skipped = 0;
  const unanchored = [];
  for (const file of orderedSourceCss) {
    const anchor = topLevelRules(file.text)[0];
    if (!anchor) { skipped += 1; unanchored.push(file.name); continue; }
    const key = `${anchor.sel}{${anchor.prop}`;
    const anywhere = built.indexOf(key);
    if (anywhere < 0) { skipped += 1; unanchored.push(file.name); continue; }
    checked += 1;
    const next = built.indexOf(key, cursor + 1);
    if (next < 0) problems.push({ file: file.name, anchor: key, after: cursor });
    else cursor = next;
  }
  if (orderedSourceCss.length > 0 && checked / orderedSourceCss.length < MIN_ANCHOR_SHARE) {
    problems.push({ file: '(check is blind)', anchor: `only ${checked} of ${orderedSourceCss.length} anchors recognised`, after: -1 });
  }
  return { problems, checked, skipped, unanchored };
}

/** Reads the real sources and the built eager CSS. */
export function checkBuiltCssOrder(clientRoot, builtCssTexts) {
  const files = execOrderedCssFiles(join(clientRoot, 'src', 'main.tsx')).map((p) => ({ name: p.slice(clientRoot.length + 1), text: readFileSync(p, 'utf8') }));
  return { files: files.length, ...findCssOrderProblems(files, builtCssTexts.join('\n')) };
}
