import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSessionLog } from "../src/log.js";
import { normalizeGeneratedSpec } from "../src/normalize.js";
import type { RecordingMetadata } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

describe("record side effects", () => {
  it("builds a stable session log", () => {
    const metadata: RecordingMetadata = {
      schemaVersion: 1,
      name: "PR-514",
      sanitizedName: "pr-514",
      branchName: "recordings/pr-514",
      entryUrl: "https://example.com",
      recordedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      restartsBeforePublish: 1,
      projectRoot: "/tmp/project",
      remoteName: "origin",
      underTestBranch: "stage",
      recordingsDir: "docs/test-volatile-recordings",
    };

    const log = buildSessionLog(metadata, [
      { type: "recording-started", at: metadata.recordedAt, entryUrl: metadata.entryUrl },
      { type: "restart", at: "2026-01-01T00:00:01.000Z" },
      { type: "save", at: "2026-01-01T00:00:02.000Z" },
    ]);

    expect(log).toContain("Under-test branch: stage");
    expect(log).toContain("Recordings dir: docs/test-volatile-recordings");
    expect(log).toContain("restart requested");
  });

  it("normalizes the generated code into a committed spec", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "replayright-record-"));
    tempDirs.push(dir);

    const metadata: RecordingMetadata = {
      schemaVersion: 1,
      name: "PR-514",
      sanitizedName: "pr-514",
      branchName: "recordings/pr-514",
      entryUrl: "https://example.com",
      recordedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      restartsBeforePublish: 0,
      projectRoot: "/tmp/project",
      remoteName: "origin",
      underTestBranch: "stage",
      recordingsDir: "docs/test-volatile-recordings",
    };

    const spec = normalizeGeneratedSpec(
      `import { test, expect } from '@playwright/test';\n\ntest('test', async ({ page }) => {\n  await page.goto('https://example.com');\n});`,
      metadata
    );
    const target = path.join(dir, "recording.spec.ts");
    await vi.importActual("../src/fs-utils.js").then(async (mod) => {
      await mod.writeTextFile(target, spec);
    });

    await expect(readFile(target, "utf8")).resolves.toContain("underTestBranch");
  });
});
