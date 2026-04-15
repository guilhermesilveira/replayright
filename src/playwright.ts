import { spawn } from "node:child_process";
import path from "node:path";
import { getPlaywrightCliPath } from "./package-paths.js";

export type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export async function runPlaywrightCommand(
  args: string[],
  cwd: string,
  envOverrides?: NodeJS.ProcessEnv
): Promise<CommandResult> {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [getPlaywrightCliPath(), ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        ...envOverrides,
      },
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
      });
    });
  });
}

export async function spawnCodegenRecorder(outputFile: string, entryUrl: string): Promise<{
  waitForExit: () => Promise<number>;
  terminate: () => void;
}> {
  const cwd = process.cwd();
  const child = spawn(
    process.execPath,
    [
      getPlaywrightCliPath(),
      "codegen",
      "--target",
      "playwright-test",
      "--output",
      path.resolve(outputFile),
      entryUrl,
    ],
    {
      cwd,
      stdio: "inherit",
      env: process.env,
    }
  );

  return {
    waitForExit: async () =>
      await new Promise<number>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code) => resolve(code ?? 1));
      }),
    terminate: () => {
      child.kill("SIGINT");
    },
  };
}
