import { expect, test, type Page } from "@playwright/test";

/**
 * Responsive sweep: every page and studio step at the QA viewport matrix.
 * Checks horizontal overflow, elements pushed off-screen, small touch targets on phones and console errors.
 * Set SHOTS_DIR to save one screenshot per viewport and step.
 */
const VIEWPORTS = [
  { w: 320, h: 568 }, { w: 375, h: 812 }, { w: 390, h: 844 }, { w: 430, h: 932 },
  { w: 768, h: 1024 }, { w: 1280, h: 800 }, { w: 1440, h: 900 },
];
const STEPS = ["Inspect", "Room", "Design", "Place", "Build", "Sort"] as const;

async function layoutProblems(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${vw}`);
    for (const el of Array.from(document.querySelectorAll("main *, header *"))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.position === "fixed") continue;
      // Inside a horizontally scrollable or clipped container is fine.
      let p = el.parentElement, clipped = false;
      while (p && p !== document.body) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { clipped = true; break; }
        p = p.parentElement;
      }
      if (!clipped && (r.right > vw + 1 || r.left < -1)) {
        out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} "${(el.textContent ?? "").trim().slice(0, 40)}" spans ${Math.round(r.left)}..${Math.round(r.right)} (viewport ${vw})`);
      }
    }
    return [...new Set(out)].slice(0, 10);
  });
}

async function smallTargets(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll("main button, main a, main select, main input:not([type=hidden])"))) {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (!r.width || s.visibility === "hidden" || s.display === "none") continue;
      if ((el as HTMLInputElement).type === "checkbox" || (el as HTMLInputElement).type === "range" || (el as HTMLInputElement).type === "file") continue;
      if (r.height < 24 || r.width < 24) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
}

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true });
};

for (const vp of VIEWPORTS) {
  test(`layout at ${vp.w}x${vp.h}`, async ({ page, browserName }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    const tag = `${browserName}-${vp.w}x${vp.h}`;
    const problems: Record<string, string[]> = {};
    const record = async (where: string) => {
      const p = await layoutProblems(page);
      if (p.length) problems[where] = p;
      if (vp.w < 768) {
        const t = await smallTargets(page);
        if (t.length) problems[`${where} (targets < 24px)`] = t;
      }
      await shot(page, `${tag}-${where}`);
    };

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "From waste to reality." })).toBeVisible();
    await record("landing");
    await page.goto("/evaluation");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await record("evaluation");

    await page.goto("/studio?demo=1");
    await expect(page.getByRole("heading", { name: "Inspect & correct your inventory" })).toBeVisible();
    for (const step of STEPS) {
      await page.getByRole("navigation", { name: "Workflow steps" }).getByRole("button", { name: step }).click();
      if (step === "Design") {
        await page.getByRole("button", { name: "Generate all designs" }).click();
        await expect(page.getByTestId("candidate").first()).toBeVisible();
        await page.getByRole("button", { name: "Use this design →" }).click();
        await expect(page.getByText("Place it in your room")).toBeVisible();
        await page.getByRole("navigation", { name: "Workflow steps" }).getByRole("button", { name: "Design" }).click();
      }
      if (step === "Sort") {
        // The whole matrix runs from one IP and can reach the API's per-IP limit (240/min). That is the limiter
        // working, not a layout bug: wait it out and use the page's own "Try again", as a user would.
        for (let i = 0; i < 3 && !(await page.getByTestId("disposition").first().isVisible().catch(() => false)); i++) {
          const retry = page.getByRole("button", { name: "Try again" });
          if (await retry.isVisible().catch(() => false)) {
            await page.waitForTimeout(30_000);
            await retry.click();
          }
          await page.getByTestId("disposition").first().waitFor({ timeout: 15_000 }).catch(() => undefined);
        }
        await expect(page.getByTestId("disposition").first()).toBeVisible();
      }
      await page.waitForLoadState("networkidle");
      await record(step.toLowerCase());
    }
    await page.goto("/studio");
    await page.getByRole("navigation", { name: "Workflow steps" }).getByRole("button", { name: "Capture" }).click();
    await expect(page.getByRole("heading", { name: "Capture your waste" })).toBeVisible();
    await record("capture");

    expect(problems, JSON.stringify(problems, null, 1)).toEqual({});
    expect(errors).toEqual([]);
  });
}
