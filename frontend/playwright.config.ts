import { defineConfig } from "@playwright/test";

/**
 * E2E against running servers (start them first):
 *   backend:  uvicorn app.main:app --port 8600   frontend: npm run dev -- -p 3600
 * Uses the system Edge/Chrome channel so no browser download is needed.
 */
export default defineConfig({
  testDir: "tests/e2e",
  testIgnore: process.env.SHOTS ? [] : ["**/screenshots.spec.ts"],
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3600",
    channel: process.env.E2E_CHANNEL ?? "msedge",
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
  },
});
