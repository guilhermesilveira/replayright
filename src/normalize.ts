import path from "node:path";
import { NAVIGATION_TRIGGER_COMMENT } from "./constants.js";
import type { RecordingMetadata } from "./types.js";

const IMPORT_PATTERN = /import\s+\{\s*test\s*,\s*expect\s*\}\s+from\s+['"]@playwright\/test['"];?/;
const TEST_HEADER_PATTERN = /test\(['"][^'"]+['"],\s*async\s*\(\{\s*page\s*\}\)\s*=>\s*\{/;
const GOTO_PATTERN = /^await page\.goto\((['"`])(?<url>.*?)\1\);$/;

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSemanticallyNavigationalAction(line: string): boolean {
  if (/\.press\((['"`])Enter\1\);$/.test(line)) {
    return true;
  }

  if (!line.endsWith(".click();")) {
    return false;
  }

  return /getByRole\((['"`])(link|button)\1/.test(line);
}

function rewriteActionToWaitForUrl(actionLine: string, targetUrl: string): string {
  const actionWithoutAwait = actionLine.replace(/^await\s+/, "");
  const urlPattern = `new RegExp(${JSON.stringify(`^${escapeForRegExp(targetUrl)}(?:[?#].*)?$`)})`;

  return [
    `await Promise.all([`,
    `  page.waitForURL(${urlPattern}),`,
    `  ${actionWithoutAwait}`,
    `]);`,
  ].join("\n");
}

export function rewriteRecordedBody(body: string, metadata: RecordingMetadata): string[] {
  const rawLines = body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const rewritten: string[] = [];
  let replacedEntryGoto = false;
  let navigationTriggeredByAction = false;

  for (const line of rawLines) {
    if (line === NAVIGATION_TRIGGER_COMMENT) {
      navigationTriggeredByAction = true;
      continue;
    }

    const gotoMatch = line.match(GOTO_PATTERN);

    if (!gotoMatch?.groups?.url) {
      rewritten.push(line);
      navigationTriggeredByAction = false;
      continue;
    }

    if (!replacedEntryGoto) {
      rewritten.push(
        `await page.goto(process.env.REPLAYRIGHT_ENTRY_URL ?? ${JSON.stringify(metadata.entryUrl)});`
      );
      replacedEntryGoto = true;
      navigationTriggeredByAction = false;
      continue;
    }

    const targetUrl = gotoMatch.groups.url;
    const previousStatement = rewritten.at(-1);

    if (
      previousStatement &&
      (navigationTriggeredByAction || isSemanticallyNavigationalAction(previousStatement))
    ) {
      rewritten.pop();
      rewritten.push(rewriteActionToWaitForUrl(previousStatement, targetUrl));
      navigationTriggeredByAction = false;
      continue;
    }

    rewritten.push(line);
    navigationTriggeredByAction = false;
  }

  if (!replacedEntryGoto) {
    rewritten.unshift(
      `await page.goto(process.env.REPLAYRIGHT_ENTRY_URL ?? ${JSON.stringify(metadata.entryUrl)});`
    );
  }

  return rewritten;
}

export function extractRecordedBody(rawGeneratedSpec: string): string {
  const withoutImport = rawGeneratedSpec.replace(IMPORT_PATTERN, "").trim();
  const headerMatch = withoutImport.match(TEST_HEADER_PATTERN);

  if (!headerMatch || headerMatch.index === undefined) {
    throw new Error("Generated Playwright spec does not contain the expected test wrapper");
  }

  const bodyStart = headerMatch.index + headerMatch[0].length;
  const bodyEnd = withoutImport.lastIndexOf("});");

  if (bodyEnd <= bodyStart) {
    throw new Error("Generated Playwright spec has an invalid test body");
  }

  return withoutImport.slice(bodyStart, bodyEnd).trim();
}

export function normalizeGeneratedSpec(
  rawGeneratedSpec: string,
  metadata: RecordingMetadata,
  domSnapshotComments = new Map<number, string>()
): string {
  const trimmed = rawGeneratedSpec.trim();

  if (!trimmed) {
    throw new Error("Generated Playwright spec is empty");
  }

  if (!IMPORT_PATTERN.test(trimmed)) {
    throw new Error(
      "Generated Playwright spec does not contain the expected @playwright/test import"
    );
  }

  const rewrittenStatements = rewriteRecordedBody(extractRecordedBody(trimmed), metadata);
  const renderedBodyLines = rewrittenStatements.flatMap((statement, index) => {
    const lines = statement.split("\n");
    const comment = domSnapshotComments.get(index);
    return comment ? [`// current DOM is ${comment}`, ...lines] : lines;
  });

  return [
    `import { test, expect } from "@playwright/test";`,
    ``,
    `const recordingMetadata = ${JSON.stringify(
      {
        name: metadata.name,
        branchName: metadata.branchName,
        entryUrl: metadata.entryUrl,
        remoteName: metadata.remoteName,
        underTestBranch: metadata.underTestBranch,
        recordingsDir: metadata.recordingsDir,
      },
      null,
      2
    )} as const;`,
    ``,
    `test.describe("Replayright recording", () => {`,
    `  test(${JSON.stringify(`recording: ${metadata.name}`)}, async ({ page }) => {`,
    `    test.info().annotations.push({`,
    `      type: "replayright-recording",`,
    `      description: JSON.stringify(recordingMetadata),`,
    `    });`,
    ...renderedBodyLines.map((line) => `    ${line}`),
    `  });`,
    `});`,
    ``,
  ].join("\n");
}

export function getNormalizedRecordingStatements(
  rawGeneratedSpec: string,
  metadata: RecordingMetadata
): string[] {
  const trimmed = rawGeneratedSpec.trim();

  if (!trimmed) {
    throw new Error("Generated Playwright spec is empty");
  }

  if (!IMPORT_PATTERN.test(trimmed)) {
    throw new Error(
      "Generated Playwright spec does not contain the expected @playwright/test import"
    );
  }

  return rewriteRecordedBody(extractRecordedBody(trimmed), metadata);
}

export function getRecordingArtifactDirectory(metadata: RecordingMetadata): string {
  return path.posix.join(
    metadata.recordingsDir,
    metadata.underTestBranch,
    metadata.sanitizedName
  );
}
