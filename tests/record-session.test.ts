import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmDiscard, promptForDisposition, runRecordingSession } from "../src/record-session.js";

describe("record-session prompts", () => {
  it("confirms discard before abandoning existing artifacts", async () => {
    const prompt = vi
      .fn<(_: string) => Promise<string>>()
      .mockResolvedValueOnce("n")
      .mockResolvedValueOnce("y");

    await expect(confirmDiscard(prompt)).resolves.toBe(false);
    await expect(confirmDiscard(prompt)).resolves.toBe(true);
  });

  it("keeps asking until a confirmed disposition is provided", async () => {
    const prompt = vi
      .fn<(_: string) => Promise<string>>()
      .mockResolvedValueOnce("a")
      .mockResolvedValueOnce("n")
      .mockResolvedValueOnce("r");

    await expect(promptForDisposition(prompt, true)).resolves.toBe("restart");
  });
});

describe("runRecordingSession", () => {
  let rawMode = false;
  let handlers = new Map<string, (chunk: Buffer) => void>();
  let stdin: NodeJS.ReadStream;
  let stdout: NodeJS.WriteStream;
  let output = "";

  beforeEach(() => {
    handlers = new Map();
    output = "";
    stdin = {
      isTTY: true,
      setRawMode: (value: boolean) => {
        rawMode = value;
      },
      resume: () => undefined,
      pause: () => undefined,
      on: (event: string, handler: (chunk: Buffer) => void) => {
        handlers.set(event, handler);
        return stdin;
      },
      off: (event: string) => {
        handlers.delete(event);
        return stdin;
      },
    } as unknown as NodeJS.ReadStream;
    stdout = {
      write: (chunk: string | Uint8Array) => {
        output += String(chunk);
        return true;
      },
    } as unknown as NodeJS.WriteStream;
  });

  afterEach(() => {
    rawMode = false;
  });

  it("supports pressing save while the recorder is active", async () => {
    let terminateCalled = false;
    let exitResolver: ((value: number) => void) | null = null;

    const sessionPromise = runRecordingSession({
      entryUrl: "https://example.com",
      outputFile: "/tmp/non-existent",
      spawnRecorder: async () => ({
        waitForExit: async () =>
          await new Promise<number>((resolve) => {
            exitResolver = resolve;
          }),
        terminate: () => {
          terminateCalled = true;
          exitResolver?.(0);
        },
      }),
      prompt: async () => "save should not prompt",
      stdin,
      stdout,
    });

    await new Promise((resolve) => setImmediate(resolve));
    handlers.get("data")?.(Buffer.from("s"));
    const session = await sessionPromise;

    expect(rawMode).toBe(false);
    expect(terminateCalled).toBe(true);
    expect(session.disposition).toBe("save");
    expect(output).toContain("Saving...");
  });
});
