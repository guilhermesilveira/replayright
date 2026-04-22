import path from "node:path";

export const DEFAULT_RECORDINGS_DIR = "docs/test-volatile-recordings";
export const RECORDING_SPEC_FILE = "recording.spec.ts";
export const RECORDING_METADATA_FILE = "recording.metadata.json";
export const RECORDING_LOG_FILE = "recording.session.log.md";
export const RAW_CODEGEN_FILE = "recording.codegen.spec.ts";
export const DOM_SNAPSHOTS_DIR = "dom";
export const USER_DATA_DIR = "user-data";
export const NAVIGATION_TRIGGER_COMMENT = "// replayright-navigation-triggered-by-action";

export const TMP_ROOT = ".tmp";
export const SESSIONS_DIR = "sessions";
export const WORKTREES_DIR = "worktrees";
export const REPLAYS_DIR = "replays";
export const GENERATED_DIR = "generated";

export function resolveProjectPath(cwd: string, ...segments: string[]): string {
  return path.join(cwd, ...segments);
}
