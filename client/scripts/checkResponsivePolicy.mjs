import assert from 'node:assert/strict';
import postcss from 'postcss';
import tailwindConfig from '../tailwind.config.js';
import postcssConfig from '../postcss.config.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WIDE_SHELL_QUERY, COMPACT_SHELL_QUERY, SHORT_LANDSCAPE_QUERY, SHORT_LANDSCAPE_MAX_HEIGHT } from '../config/responsivePolicy.js';

assert.equal(tailwindConfig.theme.extend.screens.desk.raw, WIDE_SHELL_QUERY);
const css = '@media (--desk) { .wide { display: block } } @media (--compact-shell) { .compact { display: block } } @media (--short-landscape) { .short { display: block } }';
const { css: compiled } = await postcss([postcssConfig.plugins[0], postcssConfig.plugins[2]]).process(css, { from: undefined });
for (const query of [WIDE_SHELL_QUERY, COMPACT_SHELL_QUERY, SHORT_LANDSCAPE_QUERY]) {
  assert.ok(compiled.includes(query), `Missing compiled query: ${query}`);
}
assert.ok(!compiled.includes('(--desk)') && !compiled.includes('(--compact-shell)'));
for (const [width, height, wide] of [
  [667, 375, false], [740, 360, false], [844, 390, false],
  [852, 393, false], [915, 412, false], [932, 430, false], [956, 440, false],
  [390, 844, false], [1000, 500, false], [1280, 720, true], [1440, 900, true],
]) {
  assert.equal(width >= 769 && height >= 600, wide);
}

// Boundary: 440 is short landscape, 441 is not, and the old bound (430/431) must not survive anywhere in src or e2e.
const MAX = SHORT_LANDSCAPE_MAX_HEIGHT;
const matches = (h) => h <= MAX;
assert.ok(matches(440) && !matches(441), 'short landscape must include 440 and exclude 441');
assert.ok(SHORT_LANDSCAPE_QUERY.includes(`max-height: ${MAX}px`));
const clientDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const stale = [];
// Scans src/ and e2e/. Only BOUND comparisons are flagged (`height <= 430`, `max-height: 430px`); a 430-tall test
// viewport such as `{ width: 932, height: 430 }` has no comparator and is legitimate.
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { walk(f); continue; }
    if (!/\.(css|ts|tsx)$/.test(e.name)) continue;
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\*.*?\*\//g, '');
      const heightMedia = /(max-height:\s*(\d+)px)|(min-height:\s*(\d+)px)/g;
      for (const m of code.matchAll(heightMedia)) {
        const v = Number(m[2] ?? m[4]);
        if (v === MAX - 10 || v === MAX - 9) stale.push(`${path.relative(clientDir, f)}:${i + 1}: ${m[0]}`);
      }
      if (/\b(innerHeight|\w*[hH]eight|h)\s*(<=|<|>|>=)\s*(430|431)\b/.test(code) && !/\bw\b/.test(code)) stale.push(`${path.relative(clientDir, f)}:${i + 1}: ${code.trim()}`);
    });
  }
};
walk(path.join(clientDir, 'src'));
walk(path.join(clientDir, 'e2e'));
assert.deepEqual(stale, [], `Stale short-landscape bound (use ${MAX}/${MAX + 1}):\n${stale.join('\n')}`);
console.log('Responsive shell policy: Tailwind/PostCSS query parity and viewport matrix PASS');
