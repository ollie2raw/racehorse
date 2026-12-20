/**
 * The fonts are self-hosted: no request for a font leaves the app or the website, the privacy policy does not say Google receives anything, and every
 * face the CSS names is a file we ship with its licence (docs/ops/fonts-self-hosted.md). A regression here is a privacy regression (App Store privacy
 * answers M3 in docs/ops/app-store-candidate/app-privacy-answers.md), so it is pinned.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS } from '../src/legal/legalContent.mjs';

const client = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p: string[]) => readFileSync(join(client, ...p), 'utf8');

describe('self-hosted fonts', () => {
  it('index.html, the CSP and the headers file name no Google font host', () => {
    for (const [name, text] of [
      ['client/index.html', read('index.html')],
      ['vercel.json', readFileSync(join(client, '..', 'vercel.json'), 'utf8')],
      ['client/public/_headers', read('public', '_headers')],
    ] as const) {
      expect(text, name).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    }
  });

  it('every @font-face in fonts.css points at a font file we ship, and the entry imports it', () => {
    const css = read('src', 'styles', 'fonts.css');
    const urls = [...css.matchAll(/url\('\/fonts\/([^']+)'\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThanOrEqual(14);
    for (const file of urls) expect(existsSync(join(client, 'public', 'fonts', file)), file).toBe(true);
    expect(css).not.toMatch(/https?:\/\//);
    expect(read('src', 'main.tsx')).toContain("import './styles/fonts.css'");
  });

  it('both families ship their licence text, and the two faces index.html preloads exist', () => {
    const files = readdirSync(join(client, 'public', 'fonts'));
    expect(files).toEqual(expect.arrayContaining(['OFL-Barlow-Condensed.txt', 'OFL-Outfit.txt']));
    for (const licence of ['OFL-Barlow-Condensed.txt', 'OFL-Outfit.txt']) {
      expect(read('public', 'fonts', licence)).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/i);
    }
    // Match the href whatever the attribute order, and require the two preloads to exist (an empty match must not pass).
    const preloads = [...read('index.html').matchAll(/<link[^>]*rel="preload"[^>]*href="\/fonts\/([^"]+)"[^>]*>|<link[^>]*href="\/fonts\/([^"]+)"[^>]*rel="preload"[^>]*>/g)].map((m) => m[1] ?? m[2]);
    expect(preloads.length).toBeGreaterThanOrEqual(2);
    for (const preload of preloads) expect(files, preload).toContain(preload);
  });

  it('the privacy policy no longer says Google receives the visitor\'s IP address', () => {
    const text = JSON.stringify(LEGAL_DOCUMENTS);
    expect(text).not.toMatch(/Google/);
  });
});
