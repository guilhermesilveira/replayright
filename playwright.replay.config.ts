import { defineConfig } from "playwright/test";

const outputDir =
  process.env.REPLAYRIGHT_PLAYWRIGHT_OUTPUT_DIR ?? ".tmp/playwright-output";

export default defineConfig({
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  timeout: 60_000,
  use: {
    trace: "on",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  outputDir,
});
