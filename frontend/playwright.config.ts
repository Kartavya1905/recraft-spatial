import { defineConfig, devices } from "@playwright/test";

/**
 * E2E against running servers (start them first):
 *   backend:  uvicorn app.main:app --port 8600   frontend: npm run dev -- -p 3600
 * Projects:
 *   edge     (default) system Edge, all specs; Chromium-only helpers (CDP touch) live here.
 *   firefox / webkit   cross-browser smoke + responsive sweep (npx playwright install firefox webkit).
 * Run one: npx playwright test --project=firefox
 */
const shots = process.env.SHOTS ? [] : ["**/screenshots.spec.ts"];
const crossBrowser = ["**/responsive.spec.ts", "**/smoke.spec.ts"];

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3600",
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "edge", testIgnore: shots, use: { channel: process.env.E2E_CHANNEL ?? "msedge" } },
    { name: "firefox", testMatch: crossBrowser, use: { ...devices["Desktop Firefox"], viewport: { width: 1280, height: 900 } } },
    { name: "webkit", testMatch: crossBrowser, use: { ...devices["Desktop Safari"], viewport: { width: 1280, height: 900 } } },
  ],
});
