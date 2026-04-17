export type RecordingMetadata = {
  schemaVersion: 1;
  name: string;
  sanitizedName: string;
  branchName: string;
  entryUrl: string;
  recordedAt: string;
  updatedAt: string;
  restartsBeforePublish: number;
  projectRoot: string;
  remoteName: string;
  underTestBranch: string;
  recordingsDir: string;
};

export type ReplayArtifactPaths = {
  jsonResult: string;
  traceDir: string;
  screenshotDir: string;
  videoDir: string;
  rawLog: string;
};

export type ReplayResult = {
  recordingName: string;
  branchName: string;
  recordedUrl: string;
  replayUrl: string;
  startedAt: string;
  finishedAt: string;
  exitCode: number;
  passed: boolean;
  failingTestTitle: string | null;
  errorMessage: string | null;
  artifacts: ReplayArtifactPaths;
};

export type RecordDisposition = "save" | "restart" | "abandon";

export type RecordEvent =
  | { type: "recording-started"; at: string; entryUrl: string }
  | { type: "restart"; at: string }
  | { type: "save"; at: string }
  | { type: "abandon"; at: string }
  | { type: "browser-closed"; at: string };

export type RecorderSession = {
  exitCode: number;
  disposition: RecordDisposition | null;
  recordingEntryUrl?: string;
};

export type RecordingTriggerOptions = {
  startRecordingManually?: boolean;
  startRecordingUrlPattern?: string;
};
