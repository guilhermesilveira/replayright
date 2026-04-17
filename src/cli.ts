#!/usr/bin/env node
import { Command } from "commander";
import path from "node:path";
import { DEFAULT_RECORDINGS_DIR } from "./constants.js";
import { recordCommand } from "./record.js";
import { replayCommand } from "./replay.js";

const program = new Command();

function resolveProjectRoot(project?: string): string {
  return path.resolve(project ?? process.cwd());
}

program
  .name("replayright")
  .description("Record and replay browser flows with Playwright and git-backed storage")
  .version("0.1.0");

program
  .command("record")
  .option("-p, --project <path>", "project root to operate on", process.cwd())
  .option("-r, --remote <name>", "git remote name to publish/fetch recordings", "origin")
  .option("-b, --under-test-branch <branch>", "branch under test; defaults to the current branch")
  .option(
    "--start-recording-manually",
    "open the site first and only start Playwright codegen when you trigger it"
  )
  .option(
    "--start-recording-url <regex>",
    "start Playwright codegen automatically when the full URL or absolute path matches the regex"
  )
  .option(
    "-d, --recordings-dir <path>",
    "directory inside the branch where recording artifacts are stored",
    DEFAULT_RECORDINGS_DIR
  )
  .argument("<name>", "recording name")
  .argument("<entryUrl>", "entry URL to record")
  .action(
    async (
      name: string,
      entryUrl: string,
      options: {
        project: string;
        remote: string;
        underTestBranch?: string;
        recordingsDir: string;
        startRecordingManually?: boolean;
        startRecordingUrl?: string;
      }
    ) => {
      await recordCommand(
        resolveProjectRoot(options.project),
        name,
        entryUrl,
        options.remote,
        options.underTestBranch,
        options.recordingsDir,
        {
          startRecordingManually: options.startRecordingManually,
          startRecordingUrlPattern: options.startRecordingUrl,
        }
      );
    }
  );

program
  .command("replay")
  .option("-p, --project <path>", "project root to operate on", process.cwd())
  .option("-r, --remote <name>", "git remote name to publish/fetch recordings", "origin")
  .option(
    "-d, --recordings-dir <path>",
    "directory inside the branch where recording artifacts are stored",
    DEFAULT_RECORDINGS_DIR
  )
  .argument("<name>", "recording name")
  .argument("[entryUrlOverride]", "optional override URL")
  .action(
    async (
      name: string,
      entryUrlOverride: string | undefined,
      options: { project: string; remote: string; recordingsDir: string }
    ) => {
      if (entryUrlOverride) {
        new URL(entryUrlOverride);
      }
      await replayCommand(
        resolveProjectRoot(options.project),
        name,
        entryUrlOverride,
        options.remote,
        options.recordingsDir
      );
    }
  );

void program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
});
