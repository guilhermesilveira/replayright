import { createInterface } from "node:readline";
import { fileExists } from "./fs-utils.js";
import type { RecordDisposition, RecorderSession } from "./types.js";

export type SpawnRecorder = (
  outputFile: string,
  entryUrl: string
) => Promise<{
  waitForExit: () => Promise<number>;
  terminate: () => void;
  getRecordingEntryUrl?: () => string;
}>;

export async function confirmDiscard(
  prompt: (message: string) => Promise<string>
): Promise<boolean> {
  const answer = (await prompt("Discard generated recording? [y/N] ")).trim().toLowerCase();
  return answer === "y" || answer === "yes";
}

export async function promptForDisposition(
  prompt: (message: string) => Promise<string>,
  hasArtifacts: boolean
): Promise<RecordDisposition> {
  while (true) {
    const answer = (await prompt("Choose action: [s]ave, [r]estart, [a]bandon > "))
      .trim()
      .toLowerCase();

    if (answer === "s") {
      return "save";
    }

    if (answer === "r") {
      return "restart";
    }

    if (answer === "a") {
      if (!hasArtifacts) {
        return "abandon";
      }

      const discard = await confirmDiscard(prompt);
      if (discard) {
        return "abandon";
      }
    }
  }
}

export async function runRecordingSession(options: {
  entryUrl: string;
  outputFile: string;
  spawnRecorder: SpawnRecorder;
  prompt: (message: string) => Promise<string>;
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
}): Promise<RecorderSession> {
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const recorder = await options.spawnRecorder(options.outputFile, options.entryUrl);
  let disposition: RecordDisposition | null = null;
  const isRawModeEnabled = (): boolean => stdin.isTTY;

  const withPromptMode = async <T>(callback: () => Promise<T>): Promise<T> => {
    if (stdin.isTTY) {
      stdin.setRawMode(false);
    }

    try {
      return await callback();
    } finally {
      if (stdin.isTTY && !disposition) {
        stdin.setRawMode(true);
      }
    }
  };

  const onData = async (buffer: Buffer): Promise<void> => {
    const key = buffer.toString("utf8").trim().toLowerCase();
    if (!key) {
      return;
    }

    if (key === "s") {
      disposition = "save";
      stdout.write("Saving...\n");
      recorder.terminate();
    } else if (key === "r") {
      disposition = "restart";
      stdout.write("Restarting...\n");
      recorder.terminate();
    } else if (key === "a") {
      if (await fileExists(options.outputFile)) {
        const discard = await withPromptMode(async () => await confirmDiscard(options.prompt));
        if (!discard) {
          return;
        }
      }
      disposition = "abandon";
      stdout.write("Abandoning...\n");
      recorder.terminate();
    }
  };

  if (stdin.isTTY) {
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
    stdout.write("Recording started. Press s to save, r to restart, a to abandon.\n");
  }

  const exitCode = await recorder.waitForExit();

  if (stdin.isTTY) {
    stdin.off("data", onData);
    stdin.setRawMode(false);
    stdin.pause();
  }

  if (!disposition) {
    const hasArtifacts = await fileExists(options.outputFile);
    disposition = await promptForDisposition(options.prompt, hasArtifacts);
  }

  return {
    exitCode,
    disposition,
    recordingEntryUrl: recorder.getRecordingEntryUrl?.(),
  };
}

export function createPrompt(): (message: string) => Promise<string> {
  return async (message: string) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    return await new Promise<string>((resolve) => {
      rl.question(message, (answer) => {
        rl.close();
        resolve(answer);
      });
    });
  };
}
