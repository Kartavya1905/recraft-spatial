import { expect, test } from "@playwright/test";

test("demo inventory -> room -> design -> fit -> adaptive redesign -> build -> sort", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("/studio?demo=1");
  await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
  await expect(page.getByText("Demo data").first()).toBeVisible();
  // the lithium battery is blocked by the safety gate
  await expect(page.getByTestId("item-obj_005").getByText("Not for DIY reuse")).toBeVisible();

  await page.getByRole("button", { name: "Continue to your room →" }).click();
  await expect(page.getByRole("heading", { name: "Capture your room" })).toBeVisible();
  await expect(page.getByTestId("room-surface")).toHaveCount(2);
  await page.getByRole("button", { name: "Find the best decorations →" }).click();
  // room plan: every design comes with its best spot in the room
  await expect(page.getByText(/have a spot in your room/)).toBeVisible();
  await expect(page.getByTestId("candidate").first()).toContainText("Best spot");
  await page.getByRole("button", { name: "Generate all designs" }).click();
  await expect(page.getByTestId("candidate").first()).toBeVisible();
  await expect(page.getByText("geometry matches spec")).toBeVisible();
  // battery is never allocated
  await expect(page.getByRole("row", { name: /Lithium battery obj_005 1 0 1/ })).toBeVisible();

  await page.getByRole("button", { name: "Use this design →" }).click();
  await expect(page.getByTestId("fit-result")).toContainText("Fits Study desk corner");
  await expect(page.getByText(/3D Room Preview/)).toBeVisible();

  await page.getByRole("button", { name: /Bookshelf gap/ }).first().click();
  await expect(page.getByTestId("fit-result")).toContainText("Does not fit Bookshelf gap");
  await page.getByRole("button", { name: "Redesign for this surface" }).click();
  await expect(page.getByTestId("redesign-result")).toContainText("using only your materials");
  await expect(page.getByTestId("fit-result")).toContainText("Fits Bookshelf gap");

  await page.getByRole("button", { name: "Continue to build →" }).click();
  await page.getByRole("button", { name: "I built this. Count it as reused" }).click();
  await expect(page.getByText(/Build confirmed/)).toBeVisible();

  await page.getByRole("button", { name: "Sort the leftovers →" }).click();
  await expect(page.getByText("7/7 items accounted for")).toBeVisible();
  const battery = page.getByTestId("disposition").filter({ hasText: "Lithium battery" });
  await expect(battery).toContainText("Special disposal");
  await expect(battery.getByRole("link", { name: /DSNY - Batteries/ })).toHaveAttribute("href", /nyc\.gov/);

  // switch to Jersey City: no battery rule there -> honest "needs confirmation", never a guess
  await page.getByRole("combobox").selectOption("jersey_city");
  await expect(battery).toContainText("Local guidance unavailable");
  await expect(battery).toContainText("Needs confirmation");

  expect(problems.filter((t) => /Content Security Policy|Uncaught|unmount/i.test(t))).toEqual([]);
});

test("evaluation page shows measured results", async ({ page }) => {
  await page.goto("/evaluation");
  await expect(page.getByText("Design scenarios passed")).toBeVisible();
  await expect(page.getByText("25/25")).toBeVisible();
});
