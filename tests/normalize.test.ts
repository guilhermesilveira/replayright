import { describe, expect, it } from "vitest";
import { normalizeGeneratedSpec } from "../src/normalize.js";
import type { RecordingMetadata } from "../src/types.js";

const metadata: RecordingMetadata = {
  schemaVersion: 1,
  name: "PR-514",
  sanitizedName: "pr-514",
  branchName: "recordings/pr-514",
  entryUrl: "https://example.com/login",
  recordedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  restartsBeforePublish: 0,
  projectRoot: "/tmp/project",
  remoteName: "origin",
};

describe("normalizeGeneratedSpec", () => {
  it("rewrites the generated goto to use env override first", () => {
    const raw = `
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('https://example.com/login');
  await page.getByRole('button', { name: 'Submit' }).click();
});
`;

    const normalized = normalizeGeneratedSpec(raw, metadata);
    expect(normalized).toContain('process.env.REPLAYRIGHT_ENTRY_URL ?? "https://example.com/login"');
    expect(normalized).toContain('test("recording: PR-514"');
  });
});
