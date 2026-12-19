import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** Records the demo workflow at a readable pace (b-roll for the demo video). */
export default defineConfig({
  ...base,
  timeout: 300_000,
  grep: /demo inventory/,
  outputDir: "test-results/video",
  use: {
    ...base.use,
    viewport: { width: 1280, height: 800 },
    video: { mode: "on", size: { width: 1280, height: 800 } },
    launchOptions: { slowMo: 700 },
  },
});
