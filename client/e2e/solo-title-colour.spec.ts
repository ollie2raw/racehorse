/** The Single Player title is the mode's purple everywhere: desktop, a phone browser and the app. */
import { expect, test } from "@playwright/test";

for (const [name, width, height, native] of [["desktop", 1280, 800, false], ["phone browser", 390, 844, false], ["app", 852, 393, true]] as const) {
  test(`Single Player title is purple: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => window.localStorage.setItem("hasSeenWelcome", "1"));
    await page.goto("/solo");
    const title = page.getByRole("heading", { name: "Single Player", level: 1 });
    await expect(title).toBeVisible({ timeout: 20_000 });
    if (native) await page.evaluate(() => document.documentElement.classList.add("rh-native"));
    const purple = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "var(--tier-master)";
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    await expect(title).toHaveCSS("color", purple);
    await expect(title).toHaveCSS("text-shadow", "none");
    if (process.env.SOLO_SHOTS) await page.screenshot({ path: `${process.env.SOLO_SHOTS}/${width}.png`, animations: "disabled" });
  });
}
