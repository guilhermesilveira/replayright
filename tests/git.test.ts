import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import {
  prepareRecordingBranch,
  publishRecordingBranch,
  type GitRunner,
} from "../src/git.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

describe("publishRecordingBranch", () => {
  it("prepares the local branch before recording starts", async () => {
    const repoRoot = await mkdtemp(path.join(os.tmpdir(), "replayright-git-"));
    tempDirs.push(repoRoot);

    const calls: string[][] = [];
    const gitRunner: GitRunner = async (args) => {
      calls.push(args);

      if (args[0] === "rev-parse") {
        return { exitCode: 0, stdout: `${repoRoot}\n`, stderr: "" };
      }

      if (args[0] === "show-ref") {
        return args[2] === "refs/heads/stage"
          ? { exitCode: 0, stdout: "ok\n", stderr: "" }
          : { exitCode: 1, stdout: "", stderr: "" };
      }

      if (args[0] === "ls-remote") {
        return args[3] === "stage"
          ? { exitCode: 0, stdout: "abc\trefs/heads/stage\n", stderr: "" }
          : { exitCode: 1, stdout: "", stderr: "" };
      }

      return { exitCode: 0, stdout: "", stderr: "" };
    };

    await prepareRecordingBranch({
      repoRoot,
      branchName: "stage",
      remoteName: "origin",
      baseBranch: "stage",
      gitRunner,
    });

    expect(calls).toContainEqual(["fetch", "origin", "stage", "stage"]);
    expect(calls).toContainEqual(["switch", "stage"]);
    expect(calls).toContainEqual(["merge", "--ff-only", "origin/stage"]);
  });

  it("fetches, switches to the target branch, and stages only recording files", async () => {
    const repoRoot = await mkdtemp(path.join(os.tmpdir(), "replayright-git-"));
    tempDirs.push(repoRoot);

    const calls: string[][] = [];
    const gitRunner: GitRunner = async (args) => {
      calls.push(args);

      if (args[0] === "rev-parse") {
        return { exitCode: 0, stdout: `${repoRoot}\n`, stderr: "" };
      }

      if (args[0] === "show-ref") {
        return args[2] === "refs/heads/stage"
          ? { exitCode: 0, stdout: "ok\n", stderr: "" }
          : { exitCode: 1, stdout: "", stderr: "" };
      }

      if (args[0] === "ls-remote") {
        return args[3] === "stage"
          ? { exitCode: 0, stdout: "abc\trefs/heads/stage\n", stderr: "" }
          : { exitCode: 1, stdout: "", stderr: "" };
      }

      if (args[0] === "status") {
        return { exitCode: 0, stdout: "A  docs/test-volatile-recordings/stage/pr-514/recording.spec.ts\n", stderr: "" };
      }

      return { exitCode: 0, stdout: "", stderr: "" };
    };

    await publishRecordingBranch({
      repoRoot,
      workspaceRoot: path.join(repoRoot, ".tmp"),
      branchName: "stage",
      remoteName: "origin",
      baseBranch: "stage",
      files: {
        "docs/test-volatile-recordings/stage/pr-514/recording.spec.ts": "spec",
        "docs/test-volatile-recordings/stage/pr-514/recording.metadata.json": "{}\n",
      },
      commitMessage: "recording: update PR-514",
      gitRunner,
    });

    await expect(
      readFile(
        path.join(repoRoot, "docs/test-volatile-recordings/stage/pr-514/recording.spec.ts"),
        "utf8"
      )
    ).resolves.toBe("spec");

    expect(calls).toContainEqual(["fetch", "origin", "stage", "stage"]);
    expect(calls).toContainEqual(["switch", "stage"]);
    expect(calls).toContainEqual(["merge", "--ff-only", "origin/stage"]);
    expect(calls).toContainEqual([
      "add",
      "--",
      "docs/test-volatile-recordings/stage/pr-514/recording.metadata.json",
      "docs/test-volatile-recordings/stage/pr-514/recording.spec.ts",
    ]);
    expect(calls).toContainEqual([
      "push",
      "-u",
      "origin",
      "stage",
    ]);
    expect(calls.some((args) => args[0] === "worktree")).toBe(false);
  });
});
