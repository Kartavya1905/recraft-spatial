import { expect, test } from "@playwright/test";

// Captures README / Devpost screenshots. Run: SHOTS=1 npx playwright test screenshots
const out = (n: string) => `../docs/screenshots/${n}.png`;
test.use({ viewport: { width: 1360, height: 860 } });

test("screenshots", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");
  await page.screenshot({ path: out("01-landing") });

  await page.goto("/studio");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /Live detection on sample empty-cans/ }).click();
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible({ timeout: 120_000 });
  await page.getByTestId("item-obj_007").hover();
  await page.waitForTimeout(500);
  await page.screenshot({ path: out("02-live-detection") });

  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: /Load the demo inventory/ }).click();
  await expect(page.getByTestId("item-obj_005")).toBeVisible();
  await page.screenshot({ path: out("03-inventory-safety") });

  await page.getByRole("button", { name: "Continue to your room →" }).click();
  await page.getByRole("button", { name: "Find the best decorations →" }).click();
  await expect(page.getByText(/have a spot in your room/)).toBeVisible();
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByText("geometry matches spec")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: out("04-designs-3d") });

  await page.getByRole("button", { name: "Use this design →" }).click();
  await page.getByRole("button", { name: /Bookshelf gap/ }).first().click();
  await expect(page.getByTestId("fit-result")).toContainText("Does not fit");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: out("05-does-not-fit") });
  await page.getByRole("button", { name: "Redesign for this surface" }).click();
  await expect(page.getByTestId("fit-result")).toContainText("Fits Bookshelf gap");
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: out("06-redesigned-fits") });
  await page.getByTestId("redesign-result").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: out("07-redesign-detail") });

  await page.getByRole("button", { name: "Continue to build →" }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: out("08-build") });
  await page.getByRole("button", { name: "Sort the leftovers →" }).click();
  await expect(page.getByText(/items accounted for/)).toBeVisible();
  await page.screenshot({ path: out("09-waste-plan"), fullPage: true });

  await page.goto("/evaluation");
  await expect(page.getByText("mAP@0.5")).toBeVisible();
  await page.screenshot({ path: out("10-evaluation"), fullPage: true });
});
