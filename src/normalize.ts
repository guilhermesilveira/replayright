import type { RecordingMetadata } from "./types.js";

const IMPORT_PATTERN = /import\s+\{\s*test\s*,\s*expect\s*\}\s+from\s+['"]@playwright\/test['"];?/;

export function normalizeGeneratedSpec(
  rawGeneratedSpec: string,
  metadata: RecordingMetadata
): string {
  const trimmed = rawGeneratedSpec.trim();

  if (!trimmed) {
    throw new Error("Generated Playwright spec is empty");
  }

  let normalized = trimmed;

  if (!IMPORT_PATTERN.test(normalized)) {
    throw new Error(
      "Generated Playwright spec does not contain the expected @playwright/test import"
    );
  }

  normalized = normalized.replace(IMPORT_PATTERN, "");
  normalized = normalized.replace(
    /test\(['"][^'"]+['"],\s*async\s*\(\{\s*page\s*\}\)\s*=>\s*\{/,
    `test(${JSON.stringify(`recording: ${metadata.name}`)}, async ({ page }) => {`
  );
  normalized = normalized.replace(
    /await page\.goto\((["'`]).*?\1\);/,
    `await page.goto(process.env.REPLAYRIGHT_ENTRY_URL ?? ${JSON.stringify(metadata.entryUrl)});`
  );

  return [
    `import { test, expect } from "@playwright/test";`,
    ``,
    `const recordingMetadata = ${JSON.stringify(
      {
        name: metadata.name,
        branchName: metadata.branchName,
        entryUrl: metadata.entryUrl,
        remoteName: metadata.remoteName,
      },
      null,
      2
    )} as const;`,
    ``,
    `test.describe("Replayright recording", () => {`,
    ...normalized.split("\n").map((line) => `  ${line}`),
    `});`,
    ``,
  ].join("\n");
}
