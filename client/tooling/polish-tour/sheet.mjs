// Contact sheet: node tooling/polish-tour/sheet.mjs <outDir> <sheetName> <captureName> [<captureName> ...]
// One row per capture, the three viewports side by side at native size, written to <outDir>/sheets/<sheetName>.png.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const [out, sheet, ...names] = process.argv.slice(2);
const sizes = ['667x375', '844x390', '932x430'];
const rows = names.map((n) => {
  const cells = sizes.map((s) => {
    const f = path.join(out, 'png', s, `${n}.png`);
    return fs.existsSync(f) ? `<div class="c"><img src="file://${f}"><span>${s}</span></div>` : `<div class="c miss"><span>${s} (none)</span></div>`;
  }).join('');
  return `<div class="r"><b>${n}</b><div class="row">${cells}</div></div>`;
}).join('');
const html = `<html><style>body{margin:0;background:#222;color:#ddd;font:12px system-ui}.r{padding:4px 6px}.row{display:flex;gap:6px}.c{position:relative}.c img{display:block}.c span{position:absolute;right:2px;bottom:2px;background:#000a;padding:1px 4px}.miss{width:200px;height:60px;background:#400}</style><body>${rows}</body></html>`;
fs.mkdirSync(path.join(out, 'sheets'), { recursive: true });
const html_f = path.join(out, 'sheets', `${sheet}.html`);
fs.writeFileSync(html_f, html);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 2480, height: 400 } });
await page.goto(`file://${html_f}`);
await page.screenshot({ path: path.join(out, 'sheets', `${sheet}.png`), fullPage: true });
await browser.close();
console.log('sheet', sheet, names.length, 'rows');
