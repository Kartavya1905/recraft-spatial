import { expect, test, type Page } from "@playwright/test";

/**
 * Regression for "one plastic bottle produced no design", on a phone-sized touch viewport.
 * By default the bottle is added by hand (no vision model needed). Set E2E_PHOTO to the path of a
 * one-bottle photo to run the real detector instead (needs a backend with vision enabled).
 */
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

/** Optional proof screenshots: set SHOTS_DIR to a folder. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png` });
};

async function touchDrag(page: Page, x: number, y: number, dx: number) {
  const cdp = await page.context().newCDPSession(page);
  const pt = (px: number) => [{ x: px, y, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(x) });
  for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(x + (dx * i) / 8) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("one plastic bottle -> confirm on a phone -> designs -> 3D -> place", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("/studio");
  await expect(page.getByRole("heading", { name: "Capture your waste" })).toBeVisible();

  if (process.env.E2E_PHOTO) {
    await page.locator('input[type="file"]').first().setInputFiles(process.env.E2E_PHOTO);
    await page.getByRole("button", { name: "Analyze photo" }).click();
    await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible({ timeout: 90_000 });
  } else {
    await page.getByRole("button", { name: "Inspect" }).click();
    await page.getByLabel("New item type").selectOption("plastic_bottle");
    await page.getByRole("button", { name: "Add item" }).click();
  }
  const card = page.locator('[data-testid^="item-obj_"]').filter({ hasText: "Plastic bottle" }).first();
  const id = (await card.getAttribute("data-testid"))!.replace("item-", "");

  // Locked until confirmed, with a specific reason; Continue is disabled.
  await expect(page.getByTestId(`unlock-${id}`)).toContainText("Confirm that it is plastic, clean, and undamaged");
  await expect(page.getByTestId(`unlock-${id}`)).toContainText("confirm its dimensions to unlock designs");
  await expect(page.getByRole("button", { name: "Continue to your room →" })).toBeDisabled();
  await page.getByTestId(`unlock-${id}`).scrollIntoViewIfNeeded();
  await shot(page, "1-inspect-locked");

  // Design step before confirming: explains, never blank.
  await page.getByRole("button", { name: "Design" }).click();
  await expect(page.getByTestId("not-ready")).toContainText("No item is ready for designs yet");
  await page.getByTestId("not-ready").scrollIntoViewIfNeeded();
  await shot(page, "2-design-not-ready");
  await page.getByRole("button", { name: "Confirm items in Inspect" }).click();

  // One tap for material + clean/undamaged, a second explicit tap for the approximate size.
  const quick = page.getByTestId(`quick-confirm-${id}`);
  await expect(quick).toHaveText("Yes: it is plastic, clean and undamaged");
  const box = await quick.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44); // comfortable touch target
  await quick.tap();
  await expect(page.getByTestId(`unlock-${id}`)).toContainText("Confirm its dimensions");
  await page.getByTestId(`typical-${id}`).tap();
  await expect(page.getByTestId(`unlock-${id}`)).toHaveCount(0);
  await page.getByRole("button", { name: "Continue to your room →" }).tap();

  // No room capture needed.
  await page.getByTestId("skip-room").tap();
  await page.getByRole("button", { name: "Generate all designs" }).tap();
  const cards = page.getByTestId("candidate");
  await expect(cards.first()).toBeVisible();
  await expect(cards.first()).toBeInViewport(); // results scroll into view on a phone
  await shot(page, "3-design-candidates");
  const names = await cards.allTextContents();
  expect(names.join(" ")).toMatch(/bud vase/i);
  for (const n of names) expect(n).toMatch(/1 item reused/);

  // Open the zero-cut vase: whole bottle, so its height is the bottle's 22 cm.
  await cards.filter({ hasText: /bud vase/i }).first().tap();
  const canvas = page.locator("canvas").first();
  await canvas.scrollIntoViewIfNeeded();
  await expect(canvas).toBeVisible();
  await expect(page.getByText(/geometry matches spec \(6\.5 cm × 6\.5 cm × 22\.0 cm\)/)).toBeVisible();
  // A new canvas starts at 300x150 until three.js sizes it to its container: wait for the real size.
  await expect.poll(async () => (await canvas.boundingBox())?.height ?? 0).toBeGreaterThan(300);
  const cb = (await canvas.boundingBox())!;
  expect(cb.width).toBeGreaterThan(300);
  // The model is framed: something other than background is drawn near the centre.
  await page.waitForTimeout(800);
  const before = await canvas.screenshot();
  await touchDrag(page, cb.x + cb.width * 0.3, cb.y + cb.height * 0.5, cb.width * 0.4);
  await page.waitForTimeout(800);
  const after = await canvas.screenshot();
  expect(Buffer.compare(before, after)).not.toBe(0); // touch drag rotated the view
  await shot(page, "4-design-3d");

  // The selected DesignSpec reaches the Place step.
  await page.getByRole("button", { name: "Use this design →" }).tap();
  await expect(page.getByText(/bud vase/i).first()).toBeVisible();
  await expect(page.getByText(/6\.5 cm × 6\.5 cm × 22\.0 cm|6\.5 × 6\.5 × 22/).first()).toBeVisible();

  expect(problems.filter((t) => /Uncaught|unmount|WebGL/i.test(t))).toEqual([]);
});

test("no WebGL shows a clear fallback, not a blank canvas", async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: any[]) {
      if (/webgl/i.test(kind)) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (orig as any).call(this, kind, ...rest);
    } as typeof orig;
  });
  await page.goto("/studio?demo=1");
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
  await page.getByRole("button", { name: "Design" }).click();
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByTestId("candidate").first()).toBeVisible();
  await expect(page.getByTestId("no-webgl")).toContainText("3D preview is not available");
  await expect(page.getByTestId("no-webgl")).toContainText("parts");
});
