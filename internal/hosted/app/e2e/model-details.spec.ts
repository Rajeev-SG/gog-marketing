import { expect, test } from "@playwright/test";
import { openChat } from "./audit-fixtures.js";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "short-wide-desktop", width: 1422, height: 772 },
  { name: "short-desktop", width: 1280, height: 720 },
  { name: "desktop", width: 1440, height: 900 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`@deterministic model details ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps shared token usage and reset readable above nav and footer", async ({
      page,
    }, testInfo) => {
      await openChat(page);
      await page.getByText("Model details and today's usage").click();

      const details = page.locator(".model-details");
      await expect(details).toBeVisible();
      const shared = details.locator("dt", { hasText: "Shared token capacity" });
      const reset = details.locator("dt", { hasText: "Resets" });
      const footer = page.locator("footer").last();
      const nav = page.locator('nav[aria-label="Mobile navigation"]');

      const overlaps = async (top: number, bottom: number) => {
        if (await nav.isVisible()) {
          const box = await nav.boundingBox();
          if (box && bottom > box.y + 1) return true;
        }
        const footerBox = await footer.boundingBox();
        return Boolean(footerBox && top < footerBox.y + 1 && bottom > footerBox.y - 1);
      };

      await shared.scrollIntoViewIfNeeded();
      const sharedBox = await shared.boundingBox();
      expect(sharedBox).not.toBeNull();
      expect(await overlaps(sharedBox!.y, sharedBox!.y + sharedBox!.height)).toBe(false);

      await reset.scrollIntoViewIfNeeded();
      const resetBox = await reset.boundingBox();
      const resetValueBox = await reset.locator("xpath=following-sibling::dd[1]").boundingBox();
      expect(resetBox).not.toBeNull();
      expect(resetValueBox).not.toBeNull();
      expect(resetBox!.y + resetBox!.height).toBeLessThanOrEqual(viewport.height);
      expect(resetValueBox!.y + resetValueBox!.height).toBeLessThanOrEqual(viewport.height);
      expect(await overlaps(resetBox!.y, resetBox!.y + resetBox!.height)).toBe(false);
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
