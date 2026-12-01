import type { Page } from "playwright-core";

export async function waitForDesign(page: Page) {
  await page.locator('.design-inspector[data-ready]').waitFor({ state: "attached" });
}

/** Opens the inspector explicitly in tests that exercise its fields or Frame. */
export async function waitForInspector(page: Page) {
  await waitForDesign(page);
  const control = page.getByRole("button", { name: "Open inspector", exact: true });
  if (await control.isVisible()) await control.click();
  await page.locator('.design-inspector[aria-hidden="false"][data-ready]').waitFor();
}

export async function openDesign(page: Page) {
  await page.keyboard.press("d");
  const compact = await page.evaluate(() => innerWidth <= 760 || innerWidth <= 1000 && innerHeight <= 500);
  if (compact) await waitForDesign(page);
  else await waitForInspector(page);
}

export const expandSheet = waitForInspector;
