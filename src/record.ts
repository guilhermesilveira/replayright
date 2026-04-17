import path from "node:path";
import {
  DEFAULT_RECORDINGS_DIR,
  GENERATED_DIR,
  RAW_CODEGEN_FILE,
  RECORDING_LOG_FILE,
  RECORDING_METADATA_FILE,
  RECORDING_SPEC_FILE,
  SESSIONS_DIR,
  TMP_ROOT,
} from "./constants.js";
import { ensureDir, readTextFile, removePath, writeTextFile } from "./fs-utils.js";
import { getCurrentBranch, publishRecordingBranch } from "./git.js";
import { buildSessionLog } from "./log.js";
import { writeMetadata } from "./metadata.js";
import { getRecordingBranchName, sanitizeRecordingName } from "./naming.js";
import {
  getRecordingArtifactDirectory,
  normalizeGeneratedSpec,
} from "./normalize.js";
import { spawnCodegenRecorder } from "./playwright.js";
import { createPrompt, runRecordingSession } from "./record-session.js";
import type { RecordEvent, RecordingMetadata } from "./types.js";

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
  recordingsDir = DEFAULT_RECORDINGS_DIR
): Promise<void> {
  assertValidUrl(entryUrl);
  const sanitizedName = sanitizeRecordingName(name);
  const branchName = getRecordingBranchName(name);
  const now = new Date().toISOString();
  const workspaceRoot = path.join(projectRoot, TMP_ROOT);
  const sessionRoot = path.join(workspaceRoot, SESSIONS_DIR, sanitizedName);
  const generatedRoot = path.join(sessionRoot, GENERATED_DIR);
  const rawCodegenFile = path.join(generatedRoot, RAW_CODEGEN_FILE);
  const prompt = createPrompt();
  const resolvedUnderTestBranch =
    underTestBranch ?? (await getCurrentBranch(projectRoot));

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

    const session = await runRecordingSession({
      entryUrl,
      outputFile: rawCodegenFile,
      spawnRecorder: spawnCodegenRecorder,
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
      entryUrl,
      recordedAt: now,
      updatedAt: new Date().toISOString(),
      restartsBeforePublish,
      projectRoot,
      remoteName,
      underTestBranch: resolvedUnderTestBranch,
      recordingsDir,
    };

    const rawGeneratedSpec = await readTextFile(rawCodegenFile);
    const normalizedSpec = normalizeGeneratedSpec(rawGeneratedSpec, metadata);
    const logText = buildSessionLog(metadata, events);

    const metadataPath = path.join(sessionRoot, RECORDING_METADATA_FILE);
    const normalizedSpecPath = path.join(sessionRoot, RECORDING_SPEC_FILE);
    const logPath = path.join(sessionRoot, RECORDING_LOG_FILE);
    const artifactDir = getRecordingArtifactDirectory(metadata);

    await writeMetadata(metadataPath, metadata);
    await writeTextFile(normalizedSpecPath, normalizedSpec);
    await writeTextFile(logPath, logText);

    await publishRecordingBranch({
      repoRoot: projectRoot,
      workspaceRoot,
      branchName,
      remoteName,
      baseBranch: resolvedUnderTestBranch,
      files: {
        [path.posix.join(artifactDir, RECORDING_METADATA_FILE)]: `${JSON.stringify(metadata, null, 2)}\n`,
        [path.posix.join(artifactDir, RECORDING_SPEC_FILE)]: normalizedSpec,
        [path.posix.join(artifactDir, RECORDING_LOG_FILE)]: logText,
      },
      commitMessage: `recording: update ${name}`,
    });

    console.log(
      `Recording "${name}" published to ${branchName} from ${resolvedUnderTestBranch}.`
    );
    return;
  }
}
