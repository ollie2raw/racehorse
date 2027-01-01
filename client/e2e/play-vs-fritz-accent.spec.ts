/** Owner ruling 2027-01-01: Play vs Fritz takes the chosen difficulty's colour (label, Fritz's name, format, Start Match); its title stays white. */
import { expect, test } from '@playwright/test';

test('Play vs Fritz follows the chosen difficulty, title stays white', async ({ page }) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  await page.goto('/solo/fritz');
  await expect(page.getByRole('heading', { name: 'Play vs Fritz' })).toBeVisible({ timeout: 30_000 });
  const seen = new Set<string>();
  for (const [name, token] of [['Rookie', '--tier-rookie'], ['Standard', '--pvf-tier-standard'], ['Elite', '--tier-elite'], ['Master', '--pvf-tier-master']] as const) {
    await page.locator('.pvf-tier-card').filter({ hasText: name }).click();
    const want = await page.evaluate((t) => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = `var(${t})`;
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, token);
    seen.add(want);
    // toHaveCSS retries, so the colour easing is waited out.
    await expect(page.locator('.pvf-start-btn')).toHaveCSS('background-color', want);
    await expect(page.locator('.pvf-label')).toHaveCSS('color', want);
    await expect(page.locator('.pvf-card-name')).toHaveCSS('color', want);
    await expect(page.locator('.pvf-tier-card--selected, .pvf-tier-card[aria-pressed="true"], .pvf-tier-card:has(.pvf-tier-check)').first()).toHaveCSS('border-top-color', want);
    await expect(page.locator('.pvf-deal-card--selected')).toHaveCSS('border-top-color', want);
    await expect(page.locator('.pvf-title')).toHaveCSS('color', 'rgb(255, 255, 255)');
  }
  expect(seen.size).toBe(4);
});

for (const [width, height, safe] of [[932, 430, 59], [852, 393, 59], [844, 390, 47], [667, 375, 0]] as const) {
  test(`every difficulty's text sits centred inside its card at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((inset) => {
      window.localStorage.setItem('hasSeenWelcome', '1');
      (window as unknown as { CapacitorCustomPlatform: unknown }).CapacitorCustomPlatform = { name: 'ios', plugins: {} };
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${inset}px`);
        root.style.setProperty('--rh-safe-right', `${inset}px`);
        return true;
      };
      if (!apply()) new MutationObserver((_m, o) => { if (apply()) o.disconnect(); }).observe(document, { childList: true });
    }, safe);
    await page.goto('/solo/fritz');
    await expect(page.locator('.pvf-tier-card--selected')).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const room = await page.locator('.pvf-tier-card').evaluateAll((cards) => cards.map((card) => {
      const box = card.getBoundingClientRect();
      const text = [...card.querySelectorAll('.pvf-tier-name, .pvf-tier-elo, .pvf-tier-approx')].flatMap((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return r.width ? [r] : [];
      });
      return Math.min(...text.flatMap((r) => [r.left - box.left, box.right - r.right]));
    }));
    expect(Math.min(...room), `side room per card: ${room}`).toBeGreaterThanOrEqual(3);
  });
}

test('Ghost Mode stays cyan: label and main button', async ({ page }) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  await page.goto('/solo/ghost');
  await expect(page.getByRole('heading', { name: 'Ghost Mode' })).toBeVisible({ timeout: 30_000 });
  const cyan = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--accent-ghost)';
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect(page.locator('.pvf-label')).toHaveCSS('color', cyan);
  await expect(page.locator('.pvf-start-btn')).toHaveCSS('background-color', cyan);
});
