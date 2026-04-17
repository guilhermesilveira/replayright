import path from "node:path";
import {
  DEFAULT_RECORDINGS_DIR,
  DOM_SNAPSHOTS_DIR,
  GENERATED_DIR,
  RAW_CODEGEN_FILE,
  RECORDING_LOG_FILE,
  RECORDING_METADATA_FILE,
  RECORDING_SPEC_FILE,
  SESSIONS_DIR,
  TMP_ROOT,
  USER_DATA_DIR,
} from "./constants.js";
import { ensureDir, readTextFile, removePath, writeTextFile } from "./fs-utils.js";
import { getCurrentBranch, publishRecordingBranch } from "./git.js";
import { buildSessionLog } from "./log.js";
import { writeMetadata } from "./metadata.js";
import { sanitizeRecordingName } from "./naming.js";
import {
  getRecordingArtifactDirectory,
  getNormalizedRecordingStatements,
  normalizeGeneratedSpec,
} from "./normalize.js";
import {
  captureDomSnapshots,
  spawnCodegenRecorder,
  waitForRecordingStart,
} from "./playwright.js";
import { createPrompt, runRecordingSession } from "./record-session.js";
import type {
  RecordEvent,
  RecordingMetadata,
  RecordingTriggerOptions,
} from "./types.js";

function assertValidUrl(entryUrl: string): void {
  try {
    new URL(entryUrl);
  } catch {
    throw new Error(`Invalid entry URL: ${entryUrl}`);
  }
}

export async function recordCommand(
  projectRoot: string,
  name: string,
  entryUrl: string,
  remoteName = "origin",
  underTestBranch?: string,
  recordingsDir = DEFAULT_RECORDINGS_DIR,
  triggerOptions: RecordingTriggerOptions = {}
): Promise<void> {
  assertValidUrl(entryUrl);
  const sanitizedName = sanitizeRecordingName(name);
  const now = new Date().toISOString();
  const workspaceRoot = path.join(projectRoot, TMP_ROOT);
  const sessionRoot = path.join(workspaceRoot, SESSIONS_DIR, sanitizedName);
  const generatedRoot = path.join(sessionRoot, GENERATED_DIR);
  const rawCodegenFile = path.join(generatedRoot, RAW_CODEGEN_FILE);
  const userDataDir = path.join(sessionRoot, USER_DATA_DIR);
  const domSnapshotRoot = path.join(sessionRoot, DOM_SNAPSHOTS_DIR);
  const prompt = createPrompt();
  const resolvedUnderTestBranch =
    underTestBranch ?? (await getCurrentBranch(projectRoot));
  const branchName = resolvedUnderTestBranch;

  await ensureDir(generatedRoot);

  let restartsBeforePublish = 0;
  const events: RecordEvent[] = [
    {
      type: "recording-started",
      at: now,
      entryUrl,
    },
  ];

  while (true) {
    await removePath(rawCodegenFile);
    await removePath(domSnapshotRoot);
    await ensureDir(userDataDir);

    const recordingEntryUrl = await waitForRecordingStart({
      entryUrl,
      userDataDir,
      ...triggerOptions,
    });

    const session = await runRecordingSession({
      entryUrl: recordingEntryUrl,
      outputFile: rawCodegenFile,
      spawnRecorder: (outputFile, resolvedEntryUrl) =>
        spawnCodegenRecorder(outputFile, resolvedEntryUrl, userDataDir),
      prompt,
    });

    events.push({
      type: "browser-closed",
      at: new Date().toISOString(),
    });

    if (session.disposition === "restart") {
      restartsBeforePublish += 1;
      events.push({ type: "restart", at: new Date().toISOString() });
      continue;
    }

    if (session.disposition === "abandon") {
      events.push({ type: "abandon", at: new Date().toISOString() });
      await removePath(sessionRoot);
      console.log(`Recording "${name}" abandoned.`);
      return;
    }

    if (session.disposition !== "save") {
      throw new Error("Unexpected recording disposition");
    }

    events.push({ type: "save", at: new Date().toISOString() });

    const metadata: RecordingMetadata = {
      schemaVersion: 1,
      name,
      sanitizedName,
      branchName,
      entryUrl: recordingEntryUrl,
      recordedAt: now,
      updatedAt: new Date().toISOString(),
      restartsBeforePublish,
      projectRoot,
      remoteName,
      underTestBranch: resolvedUnderTestBranch,
      recordingsDir,
    };

    const rawGeneratedSpec = await readTextFile(rawCodegenFile);
    const rewrittenStatements = getNormalizedRecordingStatements(rawGeneratedSpec, metadata);
    const artifactDir = getRecordingArtifactDirectory(metadata);
    const domSnapshotResult = await captureDomSnapshots({
      statements: rewrittenStatements,
      outputDir: domSnapshotRoot,
      userDataDir,
      stdout: process.stdout,
    });
    const domSnapshotComments = new Map<number, string>();
    const publishedFiles: Record<string, string> = {};

    for (const [statementIndex, absolutePath] of domSnapshotResult.snapshots.entries()) {
      const relativeSnapshotPath = path.posix.join(
        artifactDir,
        DOM_SNAPSHOTS_DIR,
        path.basename(absolutePath)
      );
      domSnapshotComments.set(statementIndex, relativeSnapshotPath);
      publishedFiles[relativeSnapshotPath] = await readTextFile(absolutePath);
    }

    const normalizedSpec = normalizeGeneratedSpec(
      rawGeneratedSpec,
      metadata,
      domSnapshotComments
    );
    const logText = buildSessionLog(metadata, events);

    const metadataPath = path.join(sessionRoot, RECORDING_METADATA_FILE);
    const normalizedSpecPath = path.join(sessionRoot, RECORDING_SPEC_FILE);
    const logPath = path.join(sessionRoot, RECORDING_LOG_FILE);

    await writeMetadata(metadataPath, metadata);
    await writeTextFile(normalizedSpecPath, normalizedSpec);
    await writeTextFile(logPath, logText);

    if (domSnapshotResult.warning) {
      console.warn(`Saving: ${domSnapshotResult.warning}`);
    }

    console.log("Saving: publishing recording...");

    await publishRecordingBranch({
      repoRoot: projectRoot,
      workspaceRoot,
      branchName,
      remoteName,
      baseBranch: resolvedUnderTestBranch,
      files: {
        ...publishedFiles,
        [path.posix.join(artifactDir, RECORDING_METADATA_FILE)]: `${JSON.stringify(metadata, null, 2)}\n`,
        [path.posix.join(artifactDir, RECORDING_SPEC_FILE)]: normalizedSpec,
        [path.posix.join(artifactDir, RECORDING_LOG_FILE)]: logText,
      },
      commitMessage: `recording: update ${name}`,
    });

    console.log(`Recording "${name}" published to ${branchName}.`);
    return;
  }
}
