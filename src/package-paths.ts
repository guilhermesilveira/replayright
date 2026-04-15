import { fileURLToPath } from "node:url";

export function getPlaywrightCliPath(): string {
  return fileURLToPath(new URL("../node_modules/playwright/cli.js", import.meta.url));
}

export function getReplayPlaywrightConfigPath(): string {
  return fileURLToPath(new URL("../playwright.replay.config.ts", import.meta.url));
}
