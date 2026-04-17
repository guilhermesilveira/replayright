import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { sanitizeDomSnapshotHtml } from "./dom-sanitize.js";
import { getPlaywrightCliPath } from "./package-paths.js";
import type { RecordingTriggerOptions } from "./types.js";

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

type RecorderSnippet = {
  code: string;
  domSnapshotPath?: string;
};

type RecorderEventSink = {
  actionAdded?: (_page: unknown, data: any, code: string) => void | Promise<void>;
  actionUpdated?: (_page: unknown, data: any, code: string) => void | Promise<void>;
  signalAdded?: (_page: unknown, data: any) => void | Promise<void>;
};

type InternalRecorderContext = {
  addInitScript: (script: string) => Promise<void>;
  exposeBinding: (name: string, callback: (...args: any[]) => any) => Promise<unknown>;
  pages: () => Array<{
    goto: (url: string) => Promise<void>;
    url: () => string;
    on: (event: string, cb: (...args: any[]) => void) => void;
  }>;
  newPage: () => Promise<{
    goto: (url: string) => Promise<void>;
    url: () => string;
    on: (event: string, cb: (...args: any[]) => void) => void;
  }>;
  close: () => Promise<void>;
  waitForEvent: (event: string) => Promise<unknown>;
  _enableRecorder: (params: Record<string, unknown>, sink: RecorderEventSink) => Promise<void>;
};

function compileUrlPattern(rawPattern: string): RegExp {
  try {
    return new RegExp(rawPattern);
  } catch {
    throw new Error(`Invalid --start-recording-url regex: ${rawPattern}`);
  }
}

function buildRawRecordedSpec(snippets: RecorderSnippet[]): string {
  const bodyLines = snippets.flatMap((snippet) => {
    const statementLines = snippet.code.split("\n");
    return snippet.domSnapshotPath
      ? [`// current DOM is ${snippet.domSnapshotPath}`, ...statementLines]
      : statementLines;
  });

  return [
    `import { test, expect } from "@playwright/test";`,
    ``,
    `test("test", async ({ page }) => {`,
    ...bodyLines.map((line) => `  ${line}`),
    `});`,
    ``,
  ].join("\n");
}

function buildDomCaptureScript(): string {
  return `
(() => {
  if (window.__replayrightDomCaptureInstalled) return;
  window.__replayrightDomCaptureInstalled = true;
  document.addEventListener('click', async event => {
    if (!event.isTrusted) return;
    const path = event.composedPath().map(item => {
      const nodeName = item && typeof item === 'object' && 'nodeName' in item ? item.nodeName : '';
      return typeof nodeName === 'string' ? nodeName.toLowerCase() : '';
    });
    if (path.some(name => name === 'x-pw-glass' || name.startsWith('x-pw-'))) return;
    const target = event.target;
    if (target instanceof Element && target.closest('[data-replayright-control="overlay"]')) return;
    const root = document.documentElement;
    if (!root) return;
    await window.__replayrightBeforeClickDom({ html: root.outerHTML });
  }, true);
})();
  `;
}

function buildStartOverlayScript(): string {
  return `
(() => {
  const overlayId = "__replayright_recording_overlay__";
  const remove = () => document.getElementById(overlayId)?.remove();
  window.__replayrightHideStartOverlay = remove;
  const render = () => {
    if (document.getElementById(overlayId)) return;
    const root = document.createElement("div");
    root.id = overlayId;
    root.setAttribute("data-replayright-control", "overlay");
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
    hint.textContent = "Navigate freely. Click below when you want recording to start.";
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
      remove();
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

function matchesConfiguredUrl(urlString: string, pattern: RegExp | null): boolean {
  if (!pattern) {
    return false;
  }

  try {
    const parsed = new URL(urlString);
    return (
      pattern.test(urlString) ||
      pattern.test(`${parsed.pathname}${parsed.search}${parsed.hash}`)
    );
  } catch {
    return pattern.test(urlString);
  }
}

export async function spawnCodegenRecorder(options: {
  outputFile: string;
  entryUrl: string;
  userDataDir?: string;
  domSnapshotsDir: string;
  artifactDir: string;
  stdout?: NodeJS.WriteStream;
  triggerOptions?: RecordingTriggerOptions;
}): Promise<{
  waitForExit: () => Promise<number>;
  terminate: () => void;
  getRecordingEntryUrl: () => string;
}> {
  const stdout = options.stdout ?? process.stdout;
  const snippets: RecorderSnippet[] = [];
  const pendingDomSnapshotPaths: string[] = [];
  const urlPattern = options.triggerOptions?.startRecordingUrlPattern
    ? compileUrlPattern(options.triggerOptions.startRecordingUrlPattern)
    : null;
  let domSnapshotCount = 0;
  let started = false;
  let closeRequested = false;
  let closing = false;
  let context: InternalRecorderContext | null = null;
  let currentRecordingEntryUrl = options.entryUrl;
  let resolveExit: ((code: number) => void) | null = null;
  const finishExit = (code: number): void => {
    if (!resolveExit) {
      return;
    }
    const resolve = resolveExit;
    resolveExit = null;
    resolve(code);
  };
  const closeContext = async (): Promise<void> => {
    if (!context || closing) {
      return;
    }
    closing = true;
    try {
      await context.close();
    } finally {
      finishExit(0);
    }
  };

  const writeCurrentSpec = async (): Promise<void> => {
    await writeFile(options.outputFile, buildRawRecordedSpec(snippets), "utf8");
  };

  await writeCurrentSpec();

  const exitPromise = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });

  const startRecorder = async (reason: "manual" | "url" | "immediate"): Promise<void> => {
    if (!context || started) {
      return;
    }
    started = true;
    currentRecordingEntryUrl = context.pages().at(-1)?.url() || options.entryUrl;
    snippets.push({
      code: `await page.goto(${JSON.stringify(currentRecordingEntryUrl)});`,
    });
    await writeCurrentSpec();
    if (reason !== "immediate") {
      stdout.write(`Recording from ${currentRecordingEntryUrl}\n`);
    }
    await context._enableRecorder(
      {
        language: "playwright-test",
        launchOptions: { headless: false },
        contextOptions: {},
        mode: "recording",
        handleSIGINT: false,
      },
      {
        actionAdded: async (_page, data, code) => {
          if (!code.trim()) {
            return;
          }
          const snippet: RecorderSnippet = { code };
          if (pendingDomSnapshotPaths.length > 0) {
            snippet.domSnapshotPath = pendingDomSnapshotPaths.shift();
          }
          snippets.push(snippet);
          await writeCurrentSpec();
        },
        actionUpdated: async (_page, _data, code) => {
          if (!code.trim()) {
            return;
          }
          if (!snippets.length) {
            snippets.push({ code });
          } else {
            snippets[snippets.length - 1] = {
              ...snippets[snippets.length - 1],
              code,
            };
          }
          await writeCurrentSpec();
        },
      }
    );
  };

  void (async () => {
    try {
      context = (await chromium.launchPersistentContext(options.userDataDir ?? "", {
        headless: false,
      })) as unknown as InternalRecorderContext;

      await context.exposeBinding(
        "__replayrightBeforeClickDom",
        async (_source: unknown, payload: { html?: string }) => {
          if (!payload.html) {
            return;
          }
          domSnapshotCount += 1;
          const fileName = `dom-${String(domSnapshotCount).padStart(3, "0")}.html`;
          const absolutePath = path.join(options.domSnapshotsDir, fileName);
          await mkdir(options.domSnapshotsDir, { recursive: true });
          await writeFile(absolutePath, sanitizeDomSnapshotHtml(payload.html), "utf8");
          pendingDomSnapshotPaths.push(path.posix.join(options.artifactDir, "dom", fileName));
        }
      );

      await context.addInitScript(buildDomCaptureScript());

      if (
        options.triggerOptions?.startRecordingManually ||
        options.triggerOptions?.startRecordingUrlPattern
      ) {
        await context.exposeBinding("__replayrightStartRecording", async () => {
          await startRecorder("manual");
        });
        await context.addInitScript(buildStartOverlayScript());
      }

      const page = context.pages()[0] ?? (await context.newPage());
      page.on("framenavigated", (frame: { url: () => string }) => {
        if (!started && matchesConfiguredUrl(frame.url(), urlPattern)) {
          void startRecorder("url");
        }
      });

      await page.goto(options.entryUrl);

      if (!options.triggerOptions?.startRecordingManually && !urlPattern) {
        await startRecorder("immediate");
      } else {
        stdout.write("Replayright is waiting to start recording...\n");
        if (matchesConfiguredUrl(page.url(), urlPattern)) {
          await startRecorder("url");
        }
      }

      if (closeRequested) {
        await closeContext();
        return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stdout.write(`${message}\n`);
      finishExit(1);
    }
  })();

  return {
    waitForExit: async () => await exitPromise,
    terminate: () => {
      if (context) {
        void closeContext();
      } else {
        closeRequested = true;
      }
    },
    getRecordingEntryUrl: () => currentRecordingEntryUrl,
  };
}
