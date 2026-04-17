import path from "node:path";
import {
  DEFAULT_RECORDINGS_DIR,
  RECORDING_LOG_FILE,
  RECORDING_METADATA_FILE,
  RECORDING_SPEC_FILE,
  REPLAYS_DIR,
  TMP_ROOT,
} from "./constants.js";
import { ensureDir, fileExists, writeTextFile } from "./fs-utils.js";
import {
  cleanupMaterializedBranch,
  getCurrentBranch,
  materializeRecordingBranch,
} from "./git.js";
import { buildLocalReplayLog } from "./log.js";
import { readMetadata } from "./metadata.js";
import { sanitizeRecordingName } from "./naming.js";
import { getRecordingArtifactDirectory } from "./normalize.js";
import { getReplayPlaywrightConfigPath } from "./package-paths.js";
import { runPlaywrightCommand } from "./playwright.js";
import type { ReplayResult } from "./types.js";

function extractFailingTest(stdout: string): string | null {
  const match = stdout.match(/^\s*1\)\s+(.*)$/m);
  return match?.[1]?.trim() ?? null;
}

function extractErrorMessage(stderr: string, stdout: string): string | null {
  const stderrLine = stderr
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);

  if (stderrLine) {
    return stderrLine;
  }

  const stdoutLine = stdout
    .split("\n")
    .map((line) => line.trim())
    .find((line) => /Error:|Timed out|expect\(/.test(line));

  return stdoutLine ?? null;
}

export async function replayCommand(
  projectRoot: string,
  name: string,
  entryUrlOverride?: string,
  remoteName = "origin",
  recordingsDir = DEFAULT_RECORDINGS_DIR
): Promise<void> {
  const branchName = await getCurrentBranch(projectRoot);
  const workspaceRoot = path.join(projectRoot, TMP_ROOT);
  const replayRoot = path.join(workspaceRoot, REPLAYS_DIR, branchName.replaceAll("/", "__"));

  await ensureDir(replayRoot);

  const worktreeRoot = await materializeRecordingBranch({
    repoRoot: projectRoot,
    workspaceRoot,
    branchName,
    remoteName,
  });

  const startedAt = new Date().toISOString();

  try {
    const sanitizedName = sanitizeRecordingName(name);
    const metadataFile = path.join(
      worktreeRoot,
      getRecordingArtifactDirectory({
        schemaVersion: 1,
        name,
        sanitizedName,
        branchName,
        entryUrl: "",
        recordedAt: "",
        updatedAt: "",
        restartsBeforePublish: 0,
        projectRoot,
        remoteName,
        underTestBranch: branchName,
        recordingsDir,
      }),
      RECORDING_METADATA_FILE
    );

    if (!(await fileExists(metadataFile))) {
      throw new Error(
        `Could not find ${RECORDING_METADATA_FILE} for recording "${name}" on branch "${branchName}"`
      );
    }

    const metadata = await readMetadata(metadataFile);
    const replayUrl = entryUrlOverride ?? metadata.entryUrl;
    const recordingSpecPath = path.join(path.dirname(metadataFile), RECORDING_SPEC_FILE);
    const rawLogPath = path.join(replayRoot, "playwright.raw.log");
    const jsonResultPath = path.join(replayRoot, "result.json");
    const artifactRoot = replayRoot;

    await ensureDir(artifactRoot);

    const result = await runPlaywrightCommand(
      ["test", recordingSpecPath, "--config", getReplayPlaywrightConfigPath()],
      projectRoot,
      {
        REPLAYRIGHT_ENTRY_URL: replayUrl,
        REPLAYRIGHT_PLAYWRIGHT_OUTPUT_DIR: replayRoot,
      }
    );

    const combinedOutput = `${result.stdout}\n${result.stderr}`.trim();
    await writeTextFile(rawLogPath, `${combinedOutput}\n`);

    const replayResult: ReplayResult = {
      recordingName: name,
      branchName,
      recordedUrl: metadata.entryUrl,
      replayUrl,
      startedAt,
      finishedAt: new Date().toISOString(),
      exitCode: result.exitCode,
      passed: result.exitCode === 0,
      failingTestTitle: extractFailingTest(result.stdout),
      errorMessage: extractErrorMessage(result.stderr, result.stdout),
      artifacts: {
        jsonResult: jsonResultPath,
        traceDir: artifactRoot,
        screenshotDir: artifactRoot,
        videoDir: artifactRoot,
        rawLog: rawLogPath,
      },
    };

    await writeTextFile(jsonResultPath, `${JSON.stringify(replayResult, null, 2)}\n`);
    await writeTextFile(
      path.join(replayRoot, RECORDING_LOG_FILE),
      buildLocalReplayLog(replayResult)
    );

    console.log(
      JSON.stringify(
        {
          passed: replayResult.passed,
          recordingName: replayResult.recordingName,
          branchName: replayResult.branchName,
          recordedUrl: replayResult.recordedUrl,
          replayUrl: replayResult.replayUrl,
          failingTestTitle: replayResult.failingTestTitle,
          errorMessage: replayResult.errorMessage,
          artifacts: replayResult.artifacts,
        },
        null,
        2
      )
    );

    if (!replayResult.passed) {
      process.exitCode = 1;
    }
  } finally {
    await cleanupMaterializedBranch(projectRoot, worktreeRoot);
  }
}
