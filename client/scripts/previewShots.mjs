// Takes the PR-preview Home screenshots against a served build. Usage: node scripts/previewShots.mjs <baseUrl> <outDir>
// Any request that leaves localhost is aborted, so the preview can never reach a real backend even if the build were misconfigured.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const [baseUrl, outDir] = process.argv.slice(2);
if (!baseUrl || !outDir) {
  console.error('usage: node scripts/previewShots.mjs <baseUrl> <outDir>');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const shots = [
  { file: 'home-1280x800.png', viewport: { width: 1280, height: 800 }, native: false },
  { file: 'home-390x844.png', viewport: { width: 390, height: 844 }, native: false, mobile: true },
  { file: 'home-844x390-native-landscape.png', viewport: { width: 844, height: 390 }, native: true, mobile: true },
];

const origin = new URL(baseUrl).origin;
const browser = await chromium.launch();
try {
  for (const s of shots) {
    const context = await browser.newContext({ viewport: s.viewport, isMobile: !!s.mobile, hasTouch: !!s.mobile });
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      const local = u.origin === origin || u.protocol === 'data:' || u.protocol === 'blob:' || u.hostname === '127.0.0.1' || u.hostname === 'localhost';
      return local ? route.continue() : route.abort();
    });
    await context.addInitScript((native) => {
      localStorage.setItem('hasSeenWelcome', '1');
      if (native) {
        const apply = () => document.documentElement?.classList.add('rh-native');
        apply();
        document.addEventListener('DOMContentLoaded', apply);
      }
    }, s.native);
    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${outDir}/${s.file}` });
    console.log('wrote', s.file);
    await context.close();
  }
} finally {
  await browser.close();
}
