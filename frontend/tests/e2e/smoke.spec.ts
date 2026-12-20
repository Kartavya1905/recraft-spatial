import { expect, test, type Page } from "@playwright/test";

/**
 * UI smoke suite: every user-visible control, with an assertion on the state it should produce
 * (a click alone is never the pass condition). Runs in Edge, Firefox and WebKit; no Chromium-only APIs.
 * Control IDs (C-xx) match docs/qa/CONTROL_MATRIX.md.
 */
const steps = (page: Page) => page.getByRole("navigation", { name: "Workflow steps" });
const goStep = (page: Page, name: string) => steps(page).getByRole("button", { name }).click();

async function demo(page: Page) {
  await page.goto("/studio?demo=1");
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
}

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test("C-01..C-06 landing, header and evaluation links", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Start with a photo" }).click();
  await expect(page.getByRole("heading", { name: "Capture your waste" })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Evaluation" }).click();
  await expect(page.getByText("Design scenarios passed")).toBeVisible();
  await expect(page.getByText(/^\d+\/\d+$/).first()).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Studio" }).click();
  await expect(steps(page)).toBeVisible();
  await page.getByRole("link", { name: "ReCraft Spatial" }).click();
  await page.getByRole("link", { name: "Try the demo inventory" }).click();
  await expect(page.getByText("Demo data").first()).toBeVisible();
  await expect(page.getByTestId("item-obj_005")).toContainText("Not for DIY reuse");
  await page.goto("/");
  await page.getByRole("link", { name: /Measured, not claimed/ }).click();
  await expect(page).toHaveURL(/\/evaluation$/);
  expect(errors).toEqual([]);
});

test("C-10..C-16 capture: pickers, validation and manual entry", async ({ page }) => {
  await page.goto("/studio");
  await expect(page.getByRole("heading", { name: "Capture your waste" })).toBeVisible();
  const analyze = page.getByRole("button", { name: "Analyze photo" });
  await expect(analyze).toBeDisabled(); // nothing chosen yet

  for (const name of ["Choose photo", "Take photo"]) {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name }).click();
    expect((await chooser).isMultiple()).toBe(false);
  }
  const input = page.locator('input[type="file"][aria-label="Choose photo"]');
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText(/Please choose a JPEG, PNG or WebP photo/)).toBeVisible();
  await expect(analyze).toBeDisabled();
  await input.setInputFiles({ name: "IMG_1.heic", mimeType: "image/heic", buffer: Buffer.from("x") });
  await expect(page.getByText(/HEIC photos must be converted first/)).toBeVisible();
  await input.setInputFiles({ name: "big.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(9 * 1024 * 1024, 1) });
  await expect(page.getByText(/Photos must be under 8 MB/)).toBeVisible();
  await expect(analyze).toBeDisabled();

  // A file that claims to be a JPEG but is not: refused before upload, no broken preview (QA D-10).
  await input.setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not really a jpeg at all") });
  await expect(page.getByText(/could not be opened as a photo/)).toBeVisible();
  await expect(page.getByAltText("Selected photo preview")).toHaveCount(0);
  await expect(analyze).toBeDisabled();

  await page.getByRole("button", { name: "Add items by hand →" }).click();
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to your room →" })).toBeDisabled();
});

test("C-17 demo inventory loads labelled demo data", async ({ page }) => {
  await page.goto("/studio");
  await page.getByRole("button", { name: /Load the demo inventory/ }).click();
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
  await expect(page.getByText("Demo data").first()).toBeVisible();
  await expect(page.locator('[data-testid^="item-obj_"]')).toHaveCount(5);
});

test("C-20..C-33 inspect: every inventory control changes the saved inventory", async ({ page }) => {
  await demo(page);
  const bottles = page.getByTestId("item-obj_001");
  const qty = bottles.getByLabel("obj_001 quantity");
  await expect(qty).toHaveText("2");
  await bottles.getByRole("button", { name: "Add one Plastic bottle" }).click();
  await expect(qty).toHaveText("3");
  await bottles.getByRole("button", { name: "Remove one Plastic bottle" }).click();
  await expect(qty).toHaveText("2");
  await expect(page.getByTestId("item-obj_002").getByRole("button", { name: /Remove one/ })).toBeDisabled(); // never below 1

  const ids = async () => (await page.locator('[data-testid^="item-obj_"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!)));
  // Split two bottles into two sizes.
  const beforeSplit = await ids();
  await page.getByTestId("split-obj_001").click();
  await bottles.getByLabel("obj_001 split diameter").fill("9");
  await bottles.getByLabel("obj_001 split height").fill("30");
  await bottles.getByRole("button", { name: "Split off 1" }).click();
  await expect(qty).toHaveText("1");
  await expect.poll(async () => (await ids()).length).toBe(beforeSplit.length + 1);
  const splitId = (await ids()).find((x) => !beforeSplit.includes(x))!;
  const split = page.getByTestId(splitId);
  await expect(split.getByLabel(/quantity/)).toHaveText("1");
  await expect(split.getByLabel(/Plastic bottle diameter in cm/)).toHaveValue("9");

  // Invalid sizes cannot be saved.
  const box = page.getByTestId("item-obj_002");
  const width = box.getByLabel("Cardboard box width in cm");
  await width.fill("0");
  await expect(box.getByRole("button", { name: "Save size" })).toBeDisabled();
  await width.fill("250");
  await expect(box.getByRole("button", { name: "Save size" })).toBeDisabled();
  await width.fill("38");
  await box.getByRole("button", { name: "Save size" }).click();
  await expect(box.getByText("Size (cm)", { exact: true })).toBeVisible();

  // Safety flags recalculate the status; unticking restores it.
  // Safety status is decided by the server, so the box changes once the server answers.
  await box.getByLabel("Chemical residue").click();
  await expect(box.getByLabel("Chemical residue")).toBeChecked();
  await expect(box).toContainText("Not for DIY reuse");
  await box.getByLabel("Chemical residue").click();
  await expect(box.getByLabel("Chemical residue")).not.toBeChecked();
  await expect(box).toContainText("Reusable");

  // Condition: dirty needs confirmation and offers no shortcut.
  const jar = page.getByTestId("item-obj_004");
  await jar.getByLabel("obj_004 condition").selectOption("dirty");
  await expect(jar).toContainText("Needs confirmation");
  await expect(page.getByTestId("quick-confirm-obj_004")).toHaveCount(0);
  await jar.getByLabel("obj_004 condition").selectOption("clean");
  await expect(jar).toContainText("Reusable");

  // Label and material corrections are kept.
  await jar.getByLabel("obj_004 material").selectOption("plastic");
  await expect(jar.getByLabel("obj_004 material")).toHaveValue("plastic");
  await jar.getByLabel("obj_004 material").selectOption("glass");

  // Battery: blocked, no shortcut, explains why.
  await expect(page.getByTestId("unlock-obj_005")).toContainText("cannot be reused safely");
  await expect(page.getByTestId("quick-confirm-obj_005")).toHaveCount(0);

  // Add a missed can: one tap confirms clean + smooth rims; size is a separate tap.
  const beforeAdd = await ids();
  await page.getByLabel("New item type").selectOption("metal_can");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect.poll(async () => (await ids()).length).toBe(beforeAdd.length + 1);
  const canTid = (await ids()).find((x) => !beforeAdd.includes(x))!;
  const can = page.getByTestId(canTid);
  const id = canTid.replace("item-", "");
  await expect(page.getByTestId(`quick-confirm-${id}`)).toHaveText(/rims are smooth/);
  await page.getByTestId(`quick-confirm-${id}`).click();
  await page.getByTestId(`typical-${id}`).click();
  await expect(can).toContainText("Reusable");

  // Remove a detection.
  await jar.getByRole("button", { name: "Remove (false detection)" }).click();
  await expect(page.getByTestId("item-obj_004")).toHaveCount(0);

  // Everything above was saved on the server: a reload shows the same inventory.
  await page.reload();
  await expect(page.getByTestId("item-obj_004")).toHaveCount(0);
  await expect(page.getByTestId("item-obj_001").getByLabel("obj_001 quantity")).toHaveText("1");
  await expect(page.getByTestId(canTid)).toContainText("Reusable");
  await expect(page.getByTestId(splitId)).toBeVisible();
});

test("C-40..C-47 room: manual surfaces are validated, edited, saved and removed", async ({ page }) => {
  await demo(page);
  await goStep(page, "Room");
  await expect(page.getByTestId("room-surface")).toHaveCount(2);
  await expect(page.getByTestId("method-ar")).toContainText(/Not available here|Android/); // desktop: honest fallback
  const form = page.getByTestId("surface-form");
  const add = form.getByRole("button", { name: "Add surface" });
  await form.getByLabel("Surface name").fill("Window sill");
  await form.getByLabel("Surface type").selectOption("shelf");
  for (const bad of ["0", "-5", "", "5000"]) {
    await form.getByLabel("Width in cm").fill(bad);
    await expect(add, `width "${bad}" must be refused`).toBeDisabled();
  }
  await form.getByLabel("Width in cm").fill("70");
  await form.getByLabel("Depth in cm").fill("18");
  await form.getByLabel("Free height in cm").fill("40");
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByTestId("room-surface")).toHaveCount(3);

  // Edit a saved row; Save changes persists it.
  const row = page.getByTestId("room-surface").filter({ has: page.locator('input[value="Window sill"]') });
  await row.locator('input[type="number"]').first().fill("65");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await page.reload();
  await goStep(page, "Room");
  await expect(page.getByTestId("room-surface").filter({ has: page.locator('input[value="Window sill"]') })
    .locator('input[type="number"]').first()).toHaveValue("65");

  await page.getByRole("button", { name: "Remove Window sill" }).click();
  await expect(page.getByTestId("room-surface")).toHaveCount(2);

  await page.getByRole("button", { name: "Find the best decorations →" }).click();
  await expect(page.getByText(/have a spot in your room/)).toBeVisible();
  await expect(page.getByTestId("candidate").first()).toContainText("Best spot");
});

test("C-50..C-60 design: goal, tools, finish, preview, GLB, room view", async ({ page }) => {
  await demo(page);
  await goStep(page, "Design");
  await expect(page.getByTestId("not-ready")).toHaveCount(0);
  const goal = page.locator("select").first();
  await goal.selectOption("plant_holder");
  await expect(goal).toHaveValue("plant_holder");
  await page.getByRole("button", { name: "Generate all designs" }).click();
  const cards = page.getByTestId("candidate");
  await expect(cards.first()).toBeVisible();
  // Sorted by score, best first.
  const scores = (await cards.locator(".text-xl").allTextContents()).map(Number);
  expect(scores).toEqual([...scores].sort((a, b) => b - a));

  // Clicking a card previews it.
  const second = (await cards.nth(1).locator(".font-semibold").first().textContent())!.trim();
  await cards.nth(1).click();
  await expect(page.getByRole("heading", { level: 3, name: second })).toBeVisible();
  await expect(page.getByText("geometry matches spec")).toBeVisible();

  // Finish: restyle produces a new design version with the finish pressed.
  await page.getByTestId("finish-paint_sage").click();
  await expect(page.getByTestId("finish-paint_sage")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { level: 3, name: /painted sage/i })).toBeVisible();

  // GLB download is a real binary glTF.
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download GLB" }).click();
  const file = await (await dl).createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of file) chunks.push(c as Buffer);
  const glb = Buffer.concat(chunks);
  expect(glb.subarray(0, 4).toString()).toBe("glTF");
  expect(glb.length).toBeGreaterThan(500);

  // Goal persisted on the server.
  await page.reload();
  await goStep(page, "Design");
  await expect(page.locator("select").first()).toHaveValue("plant_holder");

  // Room-aware view and its toggle.
  await page.getByTestId("room-plan").click();
  await expect(page.getByText(/have a spot in your room/)).toBeVisible();
  await page.getByRole("button", { name: "All designs", exact: true }).click();
  await expect(page.getByText(/have a spot in your room/)).toHaveCount(0);
  await page.getByRole("button", { name: "For my room", exact: true }).click();
  await expect(page.getByText(/have a spot in your room/)).toBeVisible();
});

test("C-55 tools: with no tools only zero-cut designs are offered", async ({ page }) => {
  await page.goto("/studio");
  await page.getByRole("button", { name: "Add items by hand →" }).click();
  await page.getByLabel("New item type").selectOption("plastic_bottle");
  await page.getByRole("button", { name: "Add item" }).click();
  const card = page.locator('[data-testid^="item-obj_"]').first();
  const id = (await card.getAttribute("data-testid"))!.replace("item-", "");
  await page.getByTestId(`quick-confirm-${id}`).click();
  await page.getByTestId(`typical-${id}`).click();
  await goStep(page, "Design");
  for (const t of ["Scissors", "Ruler / tape measure", "Pencil / marker"]) {
    const box = page.getByLabel(t);
    if (await box.isChecked()) {
      await box.uncheck(); // optimistic: changes at once, then the server confirms
      await expect(box).not.toBeChecked();
      await expect(box).toBeEnabled();
      await expect(box).not.toBeChecked();
    }
  }
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByTestId("candidate").first()).toBeVisible();
  const names = await page.getByTestId("candidate").locator("div.font-semibold:not(.text-xl)").allTextContents();
  expect(names.length).toBeGreaterThan(0);
  for (const n of names) expect(n).toMatch(/bud vase/i);
  await expect(page.getByText("Why other designs were rejected")).toBeVisible();
  await page.getByText("Why other designs were rejected").click();
  await expect(page.getByText(/MISSING_TOOL/).first()).toBeVisible();
});

test("C-61..C-70 place: spots, sliders, rotate, reset, redesign, AR fallback", async ({ page }) => {
  await demo(page);
  await goStep(page, "Place");
  await expect(page.getByText("Select a design first.")).toBeVisible();
  await page.getByRole("button", { name: "Go to designs" }).click();
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByTestId("candidate").first()).toBeVisible();
  await page.getByRole("button", { name: "Use this design →" }).click();
  await expect(page.getByTestId("fit-result")).toContainText("Fits Study desk corner");

  const x = page.getByLabel("Move model left or right");
  const before = await x.inputValue();
  await x.fill(String(Number(await x.getAttribute("min"))));
  expect(await x.inputValue()).not.toBe(before);
  await expect(page.getByRole("button", { name: "Back to best spot" })).toBeVisible();
  await page.getByRole("button", { name: "Back to best spot" }).click();
  await expect(x).toHaveValue(before);
  await page.getByRole("button", { name: "Rotate 90°" }).click();

  // Live AR is honestly unavailable on a desktop browser.
  await expect(page.getByRole("button", { name: /live AR/ })).toBeDisabled();

  await page.getByRole("button", { name: /Bookshelf gap/ }).first().click();
  await expect(page.getByTestId("fit-result")).toContainText("Does not fit Bookshelf gap");
  await page.getByRole("button", { name: "Redesign for this surface" }).click();
  await expect(page.getByTestId("redesign-result")).toContainText("using only your materials");
  await expect(page.getByTestId("fit-result")).toContainText("Fits Bookshelf gap");
  await expect(page.getByText("redesigned for your space")).toBeVisible();
});

test("C-71..C-80 build and sort: steps, single confirmation, municipality, sources", async ({ page }) => {
  await demo(page);
  await goStep(page, "Design");
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await page.getByRole("button", { name: "Use this design →" }).click();
  await page.getByRole("button", { name: "Continue to build →" }).click();
  const step1 = page.getByLabel("Step 1 done");
  await step1.check();
  await expect(step1).toBeChecked();
  await step1.uncheck();
  await page.getByRole("button", { name: "I built this. Count it as reused" }).click();
  await expect(page.getByText(/Build confirmed/)).toBeVisible();
  await expect(page.getByRole("button", { name: "I built this. Count it as reused" })).toHaveCount(0); // cannot count twice
  await page.reload();
  await goStep(page, "Build");
  await expect(page.getByText(/Build confirmed/)).toBeVisible();

  await goStep(page, "Sort");
  await expect(page.getByText("7/7 items accounted for")).toBeVisible();
  await expect(page.getByTestId("disposition").filter({ hasText: "Reused in your design" }).first()).toBeVisible();
  for (const a of await page.getByTestId("disposition").getByRole("link").all()) {
    expect(await a.getAttribute("href")).toMatch(/^https:\/\/(www\.)?(nyc\.gov|jerseycitynj\.gov|[a-z.]*\.nyc\.gov|[a-z.]*jerseycity[a-z.]*)\//);
  }
  await page.locator("select").first().selectOption("jersey_city");
  await expect(page.getByTestId("disposition").filter({ hasText: "Lithium battery" })).toContainText("Needs confirmation");
});

test("C-81..C-84 state: stale designs, refresh, new project", async ({ page }) => {
  await demo(page);
  await goStep(page, "Design");
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByTestId("candidate").first()).toBeVisible();
  await goStep(page, "Inspect");
  await page.getByTestId("item-obj_003").getByRole("button", { name: "Add one Metal can" }).click();
  await expect(page.getByTestId("item-obj_003").getByLabel("obj_003 quantity")).toHaveText("3");
  await goStep(page, "Design");
  await expect(page.getByText(/Previous designs are out of date/)).toBeVisible();

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("recraft-studio") ?? "{}").state?.projectId);
  await page.getByRole("button", { name: "New project" }).click();
  await expect(page.getByRole("heading", { name: "Capture your waste" })).toBeVisible();
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem("recraft-studio") ?? "{}").state?.projectId);
  expect(after).toBeTruthy();
  expect(after).not.toBe(before);
  await goStep(page, "Inspect");
  await expect(page.locator('[data-testid^="item-obj_"]')).toHaveCount(0);
  await expect(page.getByText("Demo data")).toHaveCount(0);
});

test("C-85 a lost project starts a fresh one; an API outage keeps it and offers retry", async ({ page }) => {
  await demo(page);
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem("recraft-studio") ?? "{}").state?.projectId);
  // Server down: the saved project must survive and a retry must be offered.
  await page.route("**/api/v1/**", (r) => r.abort());
  await page.reload();
  await expect(page.getByTestId("boot-failed")).toBeVisible({ timeout: 90_000 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("recraft-studio") ?? "{}").state?.projectId)).toBe(id);
  await page.unroute("**/api/v1/**");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("recraft-studio") ?? "{}").state?.projectId)).toBe(id);
  await expect(page.getByTestId("item-obj_001")).toBeVisible();
});

test("C-48..C-49 room capture methods: no camera / no AR gives a clear message, Back returns", async ({ page }) => {
  // No camera is simulated here: getUserMedia is made to fail the way a denied or missing camera does.
  await page.addInitScript(() => {
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    }
  });
  await demo(page);
  await goStep(page, "Room");
  await page.getByTestId("method-camera").click();
  await page.getByRole("button", { name: /Start camera 360/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Camera not available" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("method-camera")).toBeVisible();
  await expect(page.getByTestId("surface-form")).toBeVisible(); // the manual fallback is always there
});

test("C-07 error banner: a failed action explains itself and Dismiss hides it", async ({ page }) => {
  await demo(page);
  await goStep(page, "Design");
  await page.route("**/designs/generate", (r) => r.fulfill({
    status: 503, contentType: "application/json",
    body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "The design engine is busy. Please try again." } }),
  }));
  await page.getByRole("button", { name: "Generate all designs" }).click();
  const banner = page.getByRole("alert").filter({ hasText: "The design engine is busy" });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
  await page.unroute("**/designs/generate");
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByTestId("candidate").first()).toBeVisible();
});

test("C-18 live detection on a bundled sample photo runs the real model", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/studio");
  const btn = page.getByRole("button", { name: /Live detection on sample empty-jar\.jpg/ });
  test.skip(!(await btn.isEnabled()), "vision model not available on this server");
  await btn.click();
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible({ timeout: 180_000 });
  const items = page.locator('[data-testid^="item-obj_"]');
  await expect(items.first()).toBeVisible();
  await expect(items.first()).toContainText(/model/); // provenance shows it came from the model
  await expect(page.getByText("Demo data")).toHaveCount(0); // real detection is never labelled as demo
});
