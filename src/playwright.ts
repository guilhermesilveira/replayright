import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { expect, type Page } from "playwright/test";
import { getPlaywrightCliPath } from "./package-paths.js";

export type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type DomSnapshotCaptureResult = {
  snapshots: Map<number, string>;
  warning: string | null;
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

export async function spawnCodegenRecorder(
  outputFile: string,
  entryUrl: string,
  userDataDir?: string
): Promise<{
  waitForExit: () => Promise<number>;
  terminate: () => void;
}> {
  const cwd = process.cwd();
  const args = [
    getPlaywrightCliPath(),
    "codegen",
    "--target",
    "playwright-test",
    "--output",
    path.resolve(outputFile),
  ];

  if (userDataDir) {
    args.push("--user-data-dir", path.resolve(userDataDir));
  }

  args.push(entryUrl);

  const child = spawn(process.execPath, args, {
    cwd,
    stdio: "inherit",
    env: process.env,
  });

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

function compileUrlPattern(rawPattern: string): RegExp {
  try {
    return new RegExp(rawPattern);
  } catch {
    throw new Error(`Invalid --start-recording-url regex: ${rawPattern}`);
  }
}

function buildOverlayScript(): string {
  return `
(() => {
  const overlayId = "__replayright_recording_overlay__";
  const render = () => {
    const existing = document.getElementById(overlayId);
    if (existing) return;
    const root = document.createElement("div");
    root.id = overlayId;
    root.style.position = "fixed";
    root.style.right = "16px";
    root.style.bottom = "16px";
    root.style.zIndex = "2147483647";
    root.style.background = "rgba(15, 23, 42, 0.92)";
    root.style.color = "#f8fafc";
    root.style.padding = "12px 14px";
    root.style.borderRadius = "12px";
    root.style.boxShadow = "0 10px 25px rgba(15, 23, 42, 0.35)";
    root.style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, monospace";
    root.style.fontSize = "12px";
    root.style.lineHeight = "1.4";
    root.style.maxWidth = "340px";
    const title = document.createElement("div");
    title.textContent = "Replayright: not recording yet";
    title.style.fontWeight = "700";
    title.style.marginBottom = "8px";
    const hint = document.createElement("div");
    hint.textContent = "Navigate freely. Click below when you want Playwright codegen to start.";
    hint.style.marginBottom = "10px";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Start recording";
    button.style.background = "#22c55e";
    button.style.color = "#052e16";
    button.style.border = "0";
    button.style.padding = "8px 10px";
    button.style.borderRadius = "8px";
    button.style.cursor = "pointer";
    button.style.fontWeight = "700";
    button.addEventListener("click", async () => {
      title.textContent = "Replayright: starting recorder...";
      button.disabled = true;
      await window.__replayrightStartRecording();
    });
    root.append(title, hint, button);
    document.documentElement.appendChild(root);
  };
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", render, { once: true });
  } else {
    render();
  }
})();
  `;
}

async function installOverlay(page: Page): Promise<void> {
  await page.addInitScript(buildOverlayScript());
  try {
    await page.evaluate(buildOverlayScript());
  } catch {
    // Ignore pages that reject script injection while navigating.
  }
}

export async function waitForRecordingStart(options: {
  entryUrl: string;
  userDataDir: string;
  startRecordingManually?: boolean;
  startRecordingUrlPattern?: string;
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
}): Promise<string> {
  if (!options.startRecordingManually && !options.startRecordingUrlPattern) {
    return options.entryUrl;
  }

  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const urlPattern = options.startRecordingUrlPattern
    ? compileUrlPattern(options.startRecordingUrlPattern)
    : null;
  const context = await chromium.launchPersistentContext(options.userDataDir, {
    headless: false,
  });

  const matchesConfiguredUrl = (urlString: string): boolean => {
    if (!urlPattern) {
      return false;
    }

    try {
      const parsed = new URL(urlString);
      return (
        urlPattern.test(urlString) ||
        urlPattern.test(`${parsed.pathname}${parsed.search}${parsed.hash}`)
      );
    } catch {
      return urlPattern.test(urlString);
    }
  };

  const resolveCurrentUrl = (): string => {
    const currentUrl = context.pages().at(-1)?.url();
    return currentUrl && currentUrl !== "about:blank" ? currentUrl : options.entryUrl;
  };

  const startedUrl = await new Promise<string>((resolve) => {
    let settled = false;

    const finish = (reason: "manual" | "url") => {
      if (settled) {
        return;
      }
      settled = true;
      const currentUrl = resolveCurrentUrl();
      stdout.write(
        reason === "manual"
          ? `Replayright is starting Playwright codegen at ${currentUrl}\n`
          : `Replayright matched the configured recording URL and is starting codegen at ${currentUrl}\n`
      );
      resolve(currentUrl);
    };

    const watchPage = async (page: Page) => {
      await installOverlay(page);
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame() && matchesConfiguredUrl(frame.url())) {
          finish("url");
        }
      });
    };

    void context.exposeBinding("__replayrightStartRecording", async () => {
      finish("manual");
    });

    context.on("page", (page) => {
      void watchPage(page);
    });

    const onData = (buffer: Buffer) => {
      if (buffer.toString("utf8").trim().toLowerCase() === "r") {
        finish("manual");
      }
    };

    if (stdin.isTTY) {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
      stdout.write(
        "Replayright pre-record mode. Click the in-page button or press r in the terminal to start recording.\n"
      );
    }

    void (async () => {
      const page = context.pages()[0] ?? (await context.newPage());
      await watchPage(page);
      await page.goto(options.entryUrl);
      if (matchesConfiguredUrl(page.url())) {
        finish("url");
      }
    })();

    context.once("close", () => {
      if (stdin.isTTY) {
        stdin.off("data", onData);
        stdin.setRawMode(false);
        stdin.pause();
      }
    });
  });

  await context.close();
  return startedUrl;
}

export async function captureDomSnapshots(options: {
  statements: string[];
  outputDir: string;
  userDataDir?: string;
  stdout?: NodeJS.WriteStream;
}): Promise<DomSnapshotCaptureResult> {
  const stdout = options.stdout ?? process.stdout;
  const context = options.userDataDir
    ? await chromium.launchPersistentContext(options.userDataDir, { headless: true })
    : await (async () => {
        const browser = await chromium.launch({ headless: true });
        return await browser.newContext();
      })();
  const page = context.pages()[0] ?? (await context.newPage());
  const snapshots = new Map<number, string>();
  const clickStatements = options.statements.filter((statement) => statement.includes(".click();"));
  let warning: string | null = null;

  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(5000);

  try {
    for (let index = 0; index < options.statements.length; index += 1) {
      const statement = options.statements[index];

      if (statement.includes(".click();")) {
        stdout.write(
          `Saving: capturing DOM ${snapshots.size + 1}/${clickStatements.length} before click...\n`
        );
        const fileName = `dom-${String(snapshots.size + 1).padStart(3, "0")}.html`;
        const absolutePath = path.join(options.outputDir, fileName);
        await mkdir(options.outputDir, { recursive: true });
        await writeFile(absolutePath, await page.content(), "utf8");
        snapshots.set(index, absolutePath);
      }

      const executeStatement = new Function(
        "page",
        "expect",
        `return (async () => { ${statement} })();`
      ) as (page: Page, expect: typeof import("playwright/test").expect) => Promise<void>;
      try {
        await executeStatement(page, expect);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warning = `DOM snapshot capture stopped after statement ${index + 1}: ${message}`;
        stdout.write(`Saving: ${warning}\n`);
        break;
      }
    }
  } finally {
    await context.close();
  }

  return { snapshots, warning };
}
