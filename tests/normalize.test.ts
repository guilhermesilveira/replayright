import { describe, expect, it } from "vitest";
import { NAVIGATION_TRIGGER_COMMENT } from "../src/constants.js";
import {
  getNormalizedRecordingStatements,
  getRecordingArtifactDirectory,
  normalizeGeneratedSpec,
} from "../src/normalize.js";
import type { RecordingMetadata } from "../src/types.js";

const metadata: RecordingMetadata = {
  schemaVersion: 1,
  name: "PR-514",
  sanitizedName: "pr-514",
  branchName: "stage",
  entryUrl: "https://example.com/login",
  recordedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  restartsBeforePublish: 0,
  projectRoot: "/tmp/project",
  remoteName: "origin",
  underTestBranch: "stage",
  recordingsDir: "docs/test-volatile-recordings",
};

describe("normalizeGeneratedSpec", () => {
  it("rewrites the generated goto to use env override first", () => {
    const raw = `
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://example.com/login');
  await page.getByRole('button', { name: 'Submit' }).click();
  await page.goto('https://example.com/dashboard');
});
`;

    const normalized = normalizeGeneratedSpec(raw, metadata);
    expect(normalized).toContain('process.env.REPLAYRIGHT_ENTRY_URL ?? "https://example.com/login"');
    expect(normalized).toMatch(/page\.waitForURL\(new RegExp\("\^https:\/\/example\\\\\.com\/dashboard/);
    expect(normalized).toContain("page.getByRole('button', { name: 'Submit' }).click();");
    expect(normalized).not.toContain("await page.goto('https://example.com/dashboard');");
  });

  it("keeps direct browser navigations as goto when no navigational action caused them", () => {
    const raw = `
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://example.com/login');
  await page.locator('div').nth(1).click();
  await page.goto('https://www.google.com/');
});
`;

    const normalized = normalizeGeneratedSpec(raw, metadata);
    expect(normalized).toContain("await page.goto('https://www.google.com/');");
  });

  it("builds the artifact directory under the configured recordings root and branch", () => {
    expect(getRecordingArtifactDirectory(metadata)).toBe(
      "docs/test-volatile-recordings/stage/pr-514"
    );
  });

  it("annotates click statements with DOM snapshot paths", () => {
    const raw = `
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://example.com/login');
  await page.getByRole('button', { name: 'Submit' }).click();
});
`;

    const normalized = normalizeGeneratedSpec(
      raw,
      metadata,
      new Map([[1, "docs/test-volatile-recordings/stage/pr-514/dom/dom-001.html"]])
    );

    expect(normalized).toContain(
      "// current DOM is docs/test-volatile-recordings/stage/pr-514/dom/dom-001.html"
    );
  });

  it("rewrites locator clicks followed by tagged navigations into waitForURL", () => {
    const raw = `
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://example.com/login');
  await page.locator('[data-testid="send-button"]').click();
  ${NAVIGATION_TRIGGER_COMMENT}
  await page.goto('https://example.com/dashboard');
});
`;

    const normalized = normalizeGeneratedSpec(raw, metadata);

    expect(normalized).toContain("page.locator('[data-testid=\"send-button\"]').click();");
    expect(normalized).toContain("page.waitForURL(");
    expect(normalized).not.toContain("await page.goto('https://example.com/dashboard');");
  });

  it("extracts executable statements from the generated spec body only", () => {
    const raw = `
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://example.com/login');
  await page.getByRole('button', { name: 'Submit' }).click();
});
`;

    const statements = getNormalizedRecordingStatements(raw, metadata);

    expect(statements).toEqual([
      'await page.goto(process.env.REPLAYRIGHT_ENTRY_URL ?? "https://example.com/login");',
      "await page.getByRole('button', { name: 'Submit' }).click();",
    ]);
  });
});
