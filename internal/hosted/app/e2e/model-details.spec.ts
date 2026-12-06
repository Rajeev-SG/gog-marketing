import { expect, test } from "@playwright/test";
import { openChat } from "./audit-fixtures.js";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "short-wide-desktop", width: 1422, height: 772 },
  { name: "short-desktop", width: 1280, height: 720 },
  { name: "near-threshold-desktop", width: 1280, height: 821 },
  { name: "desktop", width: 1440, height: 900 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`@deterministic model details ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps every model-detail row and the composer readable", async ({ page }, testInfo) => {
      await openChat(page);
      await page.getByText("Model details and today's usage").click();

      const details = page.locator(".model-details");
      await expect(details).toBeVisible();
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

      const checkRow = async (locator: ReturnType<typeof details.locator>, name: string) => {
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        expect(box, name).not.toBeNull();
        expect(box!.y + box!.height, name).toBeLessThanOrEqual(viewport.height);
        expect(await overlaps(box!.y, box!.y + box!.height), name).toBe(false);
      };

      await checkRow(details.locator("dt", { hasText: "Shared token capacity" }), "shared tokens");
      await checkRow(details.locator("dt", { hasText: "Resets" }), "reset");
      await checkRow(details.locator("dt").last(), "last unavailable model");
      await checkRow(page.locator(".model-description"), "final model note");

      if (viewport.width > 900) {
        await expect(nav).toBeHidden();
        await expect(page.locator(".drawer-close")).toBeHidden();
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
