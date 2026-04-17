import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { readMetadata, writeMetadata } from "../src/metadata.js";
import type { RecordingMetadata } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

describe("metadata", () => {
  it("writes and reads metadata without losing fields", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "replayright-metadata-"));
    tempDirs.push(dir);

    const metadata: RecordingMetadata = {
      schemaVersion: 1,
      name: "PR-514",
      sanitizedName: "pr-514",
      branchName: "recordings/pr-514",
      entryUrl: "https://example.com",
      recordedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:01.000Z",
      restartsBeforePublish: 2,
      projectRoot: "/tmp/project",
      remoteName: "origin",
      underTestBranch: "stage",
      recordingsDir: "docs/test-volatile-recordings",
    };

    const filePath = path.join(dir, "recording.metadata.json");
    await writeMetadata(filePath, metadata);

    await expect(readMetadata(filePath)).resolves.toEqual(metadata);
  });
});
