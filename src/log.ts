import type { RecordEvent, ReplayResult, RecordingMetadata } from "./types.js";

function renderEvent(event: RecordEvent): string {
  switch (event.type) {
    case "recording-started":
      return `- ${event.at} - recording started at ${event.entryUrl}`;
    case "restart":
      return `- ${event.at} - restart requested`;
    case "save":
      return `- ${event.at} - save requested`;
    case "abandon":
      return `- ${event.at} - abandon requested`;
    case "browser-closed":
      return `- ${event.at} - browser/codegen session ended`;
  }
}

export function buildSessionLog(
  metadata: RecordingMetadata,
  events: RecordEvent[]
): string {
  const lines = [
    `# Replayright session log`,
    ``,
    `- Name: ${metadata.name}`,
    `- Branch: ${metadata.branchName}`,
    `- Under-test branch: ${metadata.underTestBranch}`,
    `- Original entry URL: ${metadata.entryUrl}`,
    `- Project root: ${metadata.projectRoot}`,
    `- Git remote name: ${metadata.remoteName}`,
    `- Recordings dir: ${metadata.recordingsDir}`,
    `- Recorded at: ${metadata.recordedAt}`,
    `- Last updated at: ${metadata.updatedAt}`,
    `- Restarts before publish: ${metadata.restartsBeforePublish}`,
    ``,
    `## Recording events`,
    ...events.map(renderEvent),
    ``,
    `## Replay history`,
    `- No replay history committed in v1.`,
    ``,
  ];

  return `${lines.join("\n")}\n`;
}

export function buildLocalReplayLog(result: ReplayResult): string {
  const lines = [
    `# Replay result`,
    ``,
    `- Recording name: ${result.recordingName}`,
    `- Branch: ${result.branchName}`,
    `- Recorded URL: ${result.recordedUrl}`,
    `- Replay URL: ${result.replayUrl}`,
    `- Started at: ${result.startedAt}`,
    `- Finished at: ${result.finishedAt}`,
    `- Exit code: ${result.exitCode}`,
    `- Passed: ${result.passed ? "yes" : "no"}`,
    `- Failing test: ${result.failingTestTitle ?? "n/a"}`,
    `- Error: ${result.errorMessage ?? "n/a"}`,
    ``,
    `## Artifacts`,
    `- JSON result: ${result.artifacts.jsonResult}`,
    `- Trace dir: ${result.artifacts.traceDir}`,
    `- Screenshot dir: ${result.artifacts.screenshotDir}`,
    `- Video dir: ${result.artifacts.videoDir}`,
    `- Raw log: ${result.artifacts.rawLog}`,
    ``,
  ];

  return `${lines.join("\n")}\n`;
}
