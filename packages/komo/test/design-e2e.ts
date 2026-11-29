import type { Page } from "playwright-core";

/**
 * Waits until Design mode's inspector is open and ready: its property controls and selection
 * keys have loaded (Palette marks the panel data-ready). Until the inspector shows, a page click or
 * key still belongs to the host. Wait on this, not on a fixed delay, before picking.
 */
export async function waitForInspector(page: Page) {
  await page.locator('.design-inspector[aria-hidden="false"][data-ready]').waitFor();
}

/** Opens Design mode with D and waits for its ready inspector. */
export async function openDesign(page: Page) {
  await page.keyboard.press("d");
  await waitForInspector(page);
}

/** On phones a pick leaves the sheet folded to its quick edits; this opens the full inspector. */
export async function expandSheet(page: Page) {
  const inspector = page.locator(".design-inspector");
  if (await inspector.evaluate((node) => node.hasAttribute("data-folded"))) await page.locator(".design-inspector__fold").click();
  await page.locator(".design-inspector:not([data-folded])").waitFor();
}
