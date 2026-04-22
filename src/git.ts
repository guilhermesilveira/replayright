import { spawn } from "node:child_process";
import path from "node:path";
import { ensureDir, removePath, writeTextFile } from "./fs-utils.js";

export type GitRunner = (
  args: string[],
  cwd: string
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export const defaultGitRunner: GitRunner = async (args, cwd) => {
  return await new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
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
        stdout,
        stderr,
        exitCode: code ?? 1,
      });
    });
  });
};

async function runGitOrThrow(
  gitRunner: GitRunner,
  cwd: string,
  args: string[]
): Promise<string> {
  const result = await gitRunner(args, cwd);
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

async function localBranchExists(
  gitRunner: GitRunner,
  cwd: string,
  branchName: string
): Promise<boolean> {
  const local = await gitRunner(["show-ref", "--verify", `refs/heads/${branchName}`], cwd);
  return local.exitCode === 0;
}

async function remoteBranchExists(
  gitRunner: GitRunner,
  cwd: string,
  branchName: string,
  remoteName: string
): Promise<boolean> {
  const remote = await gitRunner(["ls-remote", "--heads", remoteName, branchName], cwd);
  return remote.exitCode === 0 && remote.stdout.trim().length > 0;
}

async function branchExists(
  gitRunner: GitRunner,
  cwd: string,
  branchName: string,
  remoteName: string
): Promise<boolean> {
  return (
    (await localBranchExists(gitRunner, cwd, branchName)) ||
    (await remoteBranchExists(gitRunner, cwd, branchName, remoteName))
  );
}

async function resolveBranchRef(
  gitRunner: GitRunner,
  cwd: string,
  branchName: string,
  remoteName: string
): Promise<string> {
  if (await localBranchExists(gitRunner, cwd, branchName)) {
    return branchName;
  }

  if (await remoteBranchExists(gitRunner, cwd, branchName, remoteName)) {
    return `${remoteName}/${branchName}`;
  }

  throw new Error(
    `Could not resolve branch "${branchName}" locally or on remote "${remoteName}"`
  );
}

async function ensureGitRepo(gitRunner: GitRunner, cwd: string): Promise<void> {
  await runGitOrThrow(gitRunner, cwd, ["rev-parse", "--show-toplevel"]);
}

async function switchToBranch(
  gitRunner: GitRunner,
  repoRoot: string,
  branchName: string,
  startPoint?: string
): Promise<void> {
  const args = startPoint
    ? ["switch", "-C", branchName, startPoint]
    : ["switch", branchName];
  await runGitOrThrow(gitRunner, repoRoot, args);
}

export async function prepareRecordingBranch(options: {
  repoRoot: string;
  branchName: string;
  remoteName: string;
  baseBranch: string;
  gitRunner?: GitRunner;
}): Promise<void> {
  const gitRunner = options.gitRunner ?? defaultGitRunner;
  await ensureGitRepo(gitRunner, options.repoRoot);

  await runGitOrThrow(gitRunner, options.repoRoot, [
    "fetch",
    options.remoteName,
    options.branchName,
    options.baseBranch,
  ]);

  const targetExists = await branchExists(
    gitRunner,
    options.repoRoot,
    options.branchName,
    options.remoteName
  );

  if (targetExists) {
    if (await localBranchExists(gitRunner, options.repoRoot, options.branchName)) {
      await switchToBranch(gitRunner, options.repoRoot, options.branchName);
    } else {
      await switchToBranch(
        gitRunner,
        options.repoRoot,
        options.branchName,
        `${options.remoteName}/${options.branchName}`
      );
    }

    if (
      await remoteBranchExists(
        gitRunner,
        options.repoRoot,
        options.branchName,
        options.remoteName
      )
    ) {
      await runGitOrThrow(gitRunner, options.repoRoot, [
        "merge",
        "--ff-only",
        `${options.remoteName}/${options.branchName}`,
      ]);
    }
    return;
  }

  const baseRef = await resolveBranchRef(
    gitRunner,
    options.repoRoot,
    options.baseBranch,
    options.remoteName
  );
  await switchToBranch(gitRunner, options.repoRoot, options.branchName, baseRef);
}

export async function getCurrentBranch(
  repoRoot: string,
  gitRunner: GitRunner = defaultGitRunner
): Promise<string> {
  await ensureGitRepo(gitRunner, repoRoot);
  const branchName = await runGitOrThrow(gitRunner, repoRoot, ["branch", "--show-current"]);

  if (!branchName) {
    throw new Error(
      "Unable to determine the current branch. Pass --under-test-branch explicitly when recording from a detached HEAD."
    );
  }

  return branchName;
}

export async function publishRecordingBranch(options: {
  repoRoot: string;
  workspaceRoot: string;
  branchName: string;
  remoteName: string;
  baseBranch: string;
  files: Record<string, string>;
  commitMessage: string;
  gitRunner?: GitRunner;
}): Promise<void> {
  const gitRunner = options.gitRunner ?? defaultGitRunner;
  await prepareRecordingBranch({
    repoRoot: options.repoRoot,
    branchName: options.branchName,
    remoteName: options.remoteName,
    baseBranch: options.baseBranch,
    gitRunner,
  });

  for (const [relativePath, contents] of Object.entries(options.files)) {
    await writeTextFile(path.join(options.repoRoot, relativePath), contents);
  }

  const filePaths = Object.keys(options.files).sort();
  if (!filePaths.length) {
    return;
  }

  await runGitOrThrow(gitRunner, options.repoRoot, ["add", "--", ...filePaths]);
  const status = await runGitOrThrow(gitRunner, options.repoRoot, [
    "status",
    "--short",
    "--",
    ...filePaths,
  ]);
  if (!status.trim()) {
    return;
  }

  await runGitOrThrow(gitRunner, options.repoRoot, ["commit", "-m", options.commitMessage]);
  await runGitOrThrow(gitRunner, options.repoRoot, [
    "push",
    "-u",
    options.remoteName,
    options.branchName,
  ]);
}

export async function materializeRecordingBranch(options: {
  repoRoot: string;
  workspaceRoot: string;
  branchName: string;
  remoteName: string;
  gitRunner?: GitRunner;
}): Promise<string> {
  const gitRunner = options.gitRunner ?? defaultGitRunner;
  await ensureGitRepo(gitRunner, options.repoRoot);

  const worktreeRoot = path.join(
    options.workspaceRoot,
    "worktrees",
    `${options.branchName.replaceAll("/", "__")}-replay`
  );
  await removePath(worktreeRoot);
  await ensureDir(worktreeRoot);

  await runGitOrThrow(gitRunner, options.repoRoot, [
    "fetch",
    options.remoteName,
    options.branchName,
  ]);
  await runGitOrThrow(gitRunner, options.repoRoot, [
    "worktree",
    "add",
    "--detach",
    worktreeRoot,
    `${options.remoteName}/${options.branchName}`,
  ]);

  return worktreeRoot;
}

export async function cleanupMaterializedBranch(
  repoRoot: string,
  worktreeRoot: string,
  gitRunner?: GitRunner
): Promise<void> {
  const runner = gitRunner ?? defaultGitRunner;
  await runner(["worktree", "remove", "--force", worktreeRoot], repoRoot);
  await removePath(worktreeRoot);
}
