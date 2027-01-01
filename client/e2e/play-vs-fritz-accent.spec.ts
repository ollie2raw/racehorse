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
