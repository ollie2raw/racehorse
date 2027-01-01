/** Page titles are white everywhere (owner, 2027-01-01); purple is only Single Player's accent: desktop, a phone browser and the app. */
import { expect, test } from "@playwright/test";

for (const [name, width, height, native] of [["desktop", 1280, 800, false], ["phone browser", 390, 844, false], ["app", 852, 393, true]] as const) {
  test(`Single Player title is white: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => window.localStorage.setItem("hasSeenWelcome", "1"));
    await page.goto("/solo");
    const title = page.getByRole("heading", { name: "Single Player", level: 1 });
    await expect(title).toBeVisible({ timeout: 20_000 });
    if (native) await page.evaluate(() => document.documentElement.classList.add("rh-native"));
    const channels = (await title.evaluate((el) => getComputedStyle(el).color)).match(/[\d.]+/g)!.slice(0, 3).map(Number);
    expect(Math.min(...channels), "white, not the mode's purple").toBeGreaterThanOrEqual(225);
    await expect(title).toHaveCSS("text-shadow", "none");
    if (process.env.SOLO_SHOTS) await page.screenshot({ path: `${process.env.SOLO_SHOTS}/${width}.png`, animations: "disabled" });
  });
}
