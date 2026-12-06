import { expect, test } from "@playwright/test";
import { openChat } from "./audit-fixtures.js";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "short-wide-desktop", width: 1422, height: 772 },
  { name: "short-desktop", width: 1280, height: 720 },
  { name: "near-threshold-desktop", width: 1280, height: 821 },
  { name: "short-840-desktop", width: 1280, height: 840 },
  { name: "desktop", width: 1440, height: 900 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`@deterministic model details ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps every model-detail row and the composer readable", async ({ page }, testInfo) => {
      await openChat(page);
      const summary = page.getByText("Model details and today's usage");
      await summary.focus();
      await page.keyboard.press("Enter");

      const details = page.locator(".model-details");
      await expect(details).toBeVisible();
      const footer = page.locator("footer").last();
      const nav = page.locator('nav[aria-label="Mobile navigation"]');
      const thread = page.locator(".thread");

      const safeBounds = async () => {
        const threadBox = await thread.boundingBox();
        const footerBox = await footer.boundingBox();
        let bottom = Math.min(viewport.height, footerBox?.y ?? viewport.height);
        if (await nav.isVisible()) {
          const navBox = await nav.boundingBox();
          if (navBox) bottom = Math.min(bottom, navBox.y);
        }
        if (threadBox) bottom = Math.min(bottom, threadBox.y + threadBox.height);
        return { top: Math.max(0, threadBox?.y ?? 0), bottom };
      };

      const checkRow = async (locator: ReturnType<typeof details.locator>, name: string) => {
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        const safe = await safeBounds();
        expect(box, name).not.toBeNull();
        expect(box!.y, `${name} top`).toBeGreaterThanOrEqual(safe.top - 0.5);
        expect(box!.y + box!.height, `${name} bottom`).toBeLessThanOrEqual(safe.bottom + 0.5);
      };

      await checkRow(details.locator("dt", { hasText: "Shared token capacity" }), "shared tokens");
      await checkRow(details.locator("dt", { hasText: "Resets" }), "reset");
      await checkRow(details.locator("dt").last(), "last unavailable model");
      await checkRow(page.locator(".model-description"), "final model note");

      if (viewport.width > 900) {
        await expect(nav).toBeHidden();
        await expect(page.locator(".drawer-close")).toBeHidden();
        await expect(page.getByRole("region", { name: "Saved conversations" })).toBeVisible();
        expect(
          await page.locator(".chat-shell").evaluate((el) => getComputedStyle(el).paddingBottom),
        ).toBe("0px");
      } else {
        await expect(nav).toBeVisible();
      }

      const composer = page.getByRole("textbox", { name: "Message" });
      await composer.scrollIntoViewIfNeeded();
      await expect(composer).toBeVisible();
      await expect(page.getByRole("region", { name: "Conversation", exact: true })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);

      await page.screenshot({
        path: testInfo.outputPath(`model-details-${viewport.name}.png`),
        fullPage: true,
      });
    });
  });
}
