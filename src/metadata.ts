import { readTextFile, writeTextFile } from "./fs-utils.js";
import type { RecordingMetadata } from "./types.js";

export async function writeMetadata(
  filePath: string,
  metadata: RecordingMetadata
): Promise<void> {
  await writeTextFile(filePath, `${JSON.stringify(metadata, null, 2)}\n`);
}

export async function readMetadata(filePath: string): Promise<RecordingMetadata> {
  const raw = await readTextFile(filePath);
  return JSON.parse(raw) as RecordingMetadata;
}
