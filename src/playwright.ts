import { spawn } from "node:child_process";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { NAVIGATION_TRIGGER_COMMENT } from "./constants.js";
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
  navigationTriggeredByAction?: boolean;
};

type PendingDomSnapshot = {
  tempAbsolutePath: string;
};

type ClickInteraction = {
  type: "click";
  selector: string;
};

type FillInteraction = {
  type: "fill";
  selector: string;
  value: string;
};

type SetValueInteraction = {
  type: "setValue";
  selector: string;
  value: string;
};

type SetContentInteraction = {
  type: "setContent";
  selector: string;
  value: string;
};

type CheckInteraction = {
  type: "check";
  selector: string;
  checked: boolean;
};

type SelectInteraction = {
  type: "select";
  selector: string;
  values: string[];
};

type PressInteraction = {
  type: "press";
  selector: string;
  key: string;
};

type NavigationInteraction = {
  type: "navigation";
  url: string;
};

type PreClickInteraction = {
  type: "preClick";
  selector: string;
  html: string;
};

type RecordedInteraction =
  | ClickInteraction
  | FillInteraction
  | SetValueInteraction
  | SetContentInteraction
  | CheckInteraction
  | SelectInteraction
  | PressInteraction
  | NavigationInteraction
  | PreClickInteraction;

export type RecorderAction =
  | ClickInteraction
  | FillInteraction
  | SetValueInteraction
  | SetContentInteraction
  | CheckInteraction
  | SelectInteraction
  | PressInteraction
  | NavigationInteraction;

type RecorderPage = {
  goto: (url: string) => Promise<void>;
  url: () => string;
  on: (event: string, cb: (...args: any[]) => void) => void;
  evaluate: (pageFunction: () => void) => Promise<void>;
};

type InternalRecorderContext = {
  addInitScript: (script: string) => Promise<void>;
  exposeBinding: (name: string, callback: (...args: any[]) => any) => Promise<unknown>;
  pages: () => RecorderPage[];
  newPage: () => Promise<RecorderPage>;
  close: () => Promise<void>;
};

export type UrlTriggerMatcher = (urlString: string) => boolean;

function normalizeAbsolutePath(pathname: string): string {
  if (pathname === "/") {
    return "";
  }

  return pathname.replace(/^\/+/, "").replace(/\/+$/, "");
}

export function compileUrlMatcher(rawPattern: string): UrlTriggerMatcher {
  if (rawPattern === "") {
    return (urlString: string) => {
      try {
        return normalizeAbsolutePath(new URL(urlString).pathname) === "";
      } catch {
        return false;
      }
    };
  }

  let pattern: RegExp;
  try {
    pattern = new RegExp(rawPattern);
  } catch {
    throw new Error(`Invalid --start-recording-url regex: ${rawPattern}`);
  }

  return (urlString: string) => {
    try {
      const parsed = new URL(urlString);
      const pathWithSuffix = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      const normalizedPathWithSuffix = `${normalizeAbsolutePath(parsed.pathname)}${parsed.search}${parsed.hash}`;
      return (
        pattern.test(urlString) ||
        pattern.test(pathWithSuffix) ||
        pattern.test(normalizedPathWithSuffix)
      );
    } catch {
      return pattern.test(urlString);
    }
  };
}

function buildRawRecordedSpec(snippets: RecorderSnippet[]): string {
  const bodyLines = snippets.flatMap((snippet) => {
    const lines: string[] = [];

    if (snippet.domSnapshotPath) {
      lines.push(`// current DOM is ${snippet.domSnapshotPath}`);
    }

    if (snippet.navigationTriggeredByAction) {
      lines.push(NAVIGATION_TRIGGER_COMMENT);
    }

    lines.push(...snippet.code.split("\n"));
    return lines;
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

function buildBrowserRecorderScript(): string {
  return `
(() => {
  if (window.__replayrightInteractionCaptureInstalled) return;
  window.__replayrightInteractionCaptureInstalled = true;

  const overlaySelector = '[data-replayright-control="overlay"]';
  const lastValueSignatures = new Map();
  let lastEmittedUrl = null;

  function emit(payload) {
    if (typeof window.__replayrightRecordInteraction !== "function") return;
    void window.__replayrightRecordInteraction(payload);
  }

  function emitNavigation() {
    const nextUrl = window.location.href;
    if (nextUrl === lastEmittedUrl) return;
    lastEmittedUrl = nextUrl;
    emit({ type: "navigation", url: nextUrl });
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return value.replace(/[^a-zA-Z0-9_-]/g, character => {
      return "\\" + character.charCodeAt(0).toString(16) + " ";
    });
  }

  function escapeAttributeValue(value) {
    return value.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"');
  }

  function isUniqueSelector(selector) {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  }

  function buildDirectSelector(element) {
    const dataTestId = element.getAttribute("data-testid");
    if (dataTestId) {
      const selector = '[data-testid="' + escapeAttributeValue(dataTestId) + '"]';
      if (isUniqueSelector(selector)) return selector;
    }

    if (element.id) {
      const selector = "#" + cssEscape(element.id);
      if (isUniqueSelector(selector)) return selector;
    }

    const tagName = element.tagName.toLowerCase();
    const name = element.getAttribute("name");
    if (name) {
      const selector = tagName + '[name="' + escapeAttributeValue(name) + '"]';
      if (isUniqueSelector(selector)) return selector;
    }

    const ariaLabel = element.getAttribute("aria-label");
    if (ariaLabel) {
      const selector = tagName + '[aria-label="' + escapeAttributeValue(ariaLabel) + '"]';
      if (isUniqueSelector(selector)) return selector;
    }

    const placeholder = element.getAttribute("placeholder");
    if (placeholder) {
      const selector = tagName + '[placeholder="' + escapeAttributeValue(placeholder) + '"]';
      if (isUniqueSelector(selector)) return selector;
    }

    return null;
  }

  function buildSegment(element) {
    if (element.id) {
      return "#" + cssEscape(element.id);
    }

    const dataTestId = element.getAttribute("data-testid");
    if (dataTestId) {
      return '[data-testid="' + escapeAttributeValue(dataTestId) + '"]';
    }

    const tagName = element.tagName.toLowerCase();
    const name = element.getAttribute("name");
    if (name) {
      return tagName + '[name="' + escapeAttributeValue(name) + '"]';
    }

    const ariaLabel = element.getAttribute("aria-label");
    if (ariaLabel) {
      return tagName + '[aria-label="' + escapeAttributeValue(ariaLabel) + '"]';
    }

    const placeholder = element.getAttribute("placeholder");
    if (placeholder) {
      return tagName + '[placeholder="' + escapeAttributeValue(placeholder) + '"]';
    }

    let segment = tagName;
    const parent = element.parentElement;
    if (!parent) {
      return segment;
    }

    const sameTagSiblings = Array.from(parent.children).filter(child => child.tagName === element.tagName);
    if (sameTagSiblings.length > 1) {
      segment += ':nth-of-type(' + (sameTagSiblings.indexOf(element) + 1) + ')';
    }

    return segment;
  }

  function buildSelector(element) {
    const directSelector = buildDirectSelector(element);
    if (directSelector) {
      return directSelector;
    }

    const segments = [];
    let current = element;

    while (current) {
      segments.unshift(buildSegment(current));
      const selector = segments.join(" > ");
      if (isUniqueSelector(selector)) {
        return selector;
      }
      current = current.parentElement;
    }

    return segments.join(" > ");
  }

  function getEventElement(target) {
    if (target instanceof Element) {
      return target;
    }

    if (target instanceof Node) {
      return target.parentElement;
    }

    return null;
  }

  function shouldIgnorePath(event) {
    return event.composedPath().some(item => {
      const nodeName = item && typeof item === "object" && "nodeName" in item ? item.nodeName : "";
      return typeof nodeName === "string" && (nodeName.toLowerCase() === "x-pw-glass" || nodeName.toLowerCase().startsWith("x-pw-"));
    });
  }

  function shouldIgnoreElement(element) {
    return !!element.closest(overlaySelector);
  }

  function findClickTarget(element) {
    return element.closest(
      'button, a, input, textarea, select, label, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [data-testid], [contenteditable=""], [contenteditable="true"]'
    ) || element;
  }

  function findValueTarget(element) {
    return element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
  }

  function getDoctypePrefix() {
    const docType = document.doctype;
    if (!docType) return "";

    let rendered = "<!DOCTYPE " + docType.name;
    if (docType.publicId) {
      rendered += ' PUBLIC "' + docType.publicId + '"';
    } else if (docType.systemId) {
      rendered += " SYSTEM";
    }

    if (docType.systemId) {
      rendered += ' "' + docType.systemId + '"';
    }

    return rendered + ">";
  }

  function getFullDocumentHtml() {
    const root = document.documentElement;
    if (!root) return "";
    const docType = getDoctypePrefix();
    return docType ? docType + "\\n" + root.outerHTML : root.outerHTML;
  }

  function signatureForValuePayload(payload) {
    switch (payload.type) {
      case "fill":
      case "setValue":
      case "setContent":
        return payload.type + ":" + payload.selector + ":" + payload.value;
      case "check":
        return payload.type + ":" + payload.selector + ":" + String(payload.checked);
      case "select":
        return payload.type + ":" + payload.selector + ":" + payload.values.join("\\u0000");
      default:
        return null;
    }
  }

  function buildValuePayload(element) {
    const selector = buildSelector(element);
    if (!selector) return null;

    if (element instanceof HTMLSelectElement) {
      return {
        type: "select",
        selector,
        values: Array.from(element.selectedOptions).map(option => option.value),
      };
    }

    if (element instanceof HTMLInputElement) {
      const inputType = (element.type || "text").toLowerCase();
      if (inputType === "checkbox" || inputType === "radio") {
        return {
          type: "check",
          selector,
          checked: element.checked,
        };
      }

      if (inputType === "file") {
        return null;
      }

      if (["text", "email", "number", "password", "search", "tel", "url", "date", "datetime-local", "month", "time", "week"].includes(inputType)) {
        return {
          type: "fill",
          selector,
          value: element.value,
        };
      }

      return {
        type: "setValue",
        selector,
        value: element.value,
      };
    }

    if (element instanceof HTMLTextAreaElement) {
      return {
        type: "fill",
        selector,
        value: element.value,
      };
    }

    if (element instanceof HTMLElement && element.isContentEditable) {
      return {
        type: "setContent",
        selector,
        value: element.innerText,
      };
    }

    return null;
  }

  function emitValuePayload(payload) {
    const signature = signatureForValuePayload(payload);
    if (!signature) return;
    if (lastValueSignatures.get(payload.selector) === signature) return;
    lastValueSignatures.set(payload.selector, signature);
    emit(payload);
  }

  document.addEventListener("pointerdown", event => {
    if (!event.isTrusted || shouldIgnorePath(event)) return;
    const element = getEventElement(event.target);
    if (!element || shouldIgnoreElement(element)) return;
    const clickTarget = findClickTarget(element);
    const selector = buildSelector(clickTarget);
    if (!selector) return;
    emit({
      type: "preClick",
      selector,
      html: getFullDocumentHtml(),
    });
  }, true);

  document.addEventListener("click", event => {
    if (!event.isTrusted || shouldIgnorePath(event)) return;
    const element = getEventElement(event.target);
    if (!element || shouldIgnoreElement(element)) return;
    const clickTarget = findClickTarget(element);
    const selector = buildSelector(clickTarget);
    if (!selector) return;
    emit({
      type: "click",
      selector,
    });
  }, true);

  document.addEventListener("input", event => {
    if (!event.isTrusted) return;
    const element = getEventElement(event.target);
    if (!element || shouldIgnoreElement(element)) return;
    const valueTarget = findValueTarget(element);
    if (!valueTarget) return;
    const payload = buildValuePayload(valueTarget);
    if (!payload) return;
    emitValuePayload(payload);
  }, true);

  document.addEventListener("change", event => {
    if (!event.isTrusted) return;
    const element = getEventElement(event.target);
    if (!element || shouldIgnoreElement(element)) return;
    const valueTarget = findValueTarget(element);
    if (!valueTarget) return;
    const payload = buildValuePayload(valueTarget);
    if (!payload) return;
    emitValuePayload(payload);
  }, true);

  document.addEventListener("keydown", event => {
    if (!event.isTrusted || event.repeat) return;
    if (event.key !== "Enter" && event.key !== "NumpadEnter") return;
    const element = getEventElement(event.target);
    if (!element || shouldIgnoreElement(element)) return;
    const pressTarget = findClickTarget(element);
    const selector = buildSelector(pressTarget);
    if (!selector) return;
    emit({
      type: "press",
      selector,
      key: "Enter",
    });
  }, true);

  const wrapHistoryMethod = methodName => {
    const original = history[methodName];
    if (typeof original !== "function") return;
    history[methodName] = function(...args) {
      const result = original.apply(this, args);
      queueMicrotask(emitNavigation);
      return result;
    };
  };

  wrapHistoryMethod("pushState");
  wrapHistoryMethod("replaceState");

  window.addEventListener("popstate", emitNavigation, true);
  window.addEventListener("hashchange", emitNavigation, true);
  window.addEventListener("load", emitNavigation, true);
})();
  `;
}

function describeTriggerMode(triggerOptions?: RecordingTriggerOptions): string {
  if (triggerOptions?.startRecordingManually) {
    return "manual start button or terminal trigger";
  }

  if (triggerOptions?.startRecordingUrlPattern !== undefined) {
    return triggerOptions.startRecordingUrlPattern === ""
      ? 'URL path matches exactly ""'
      : `URL path/full URL matches regex ${JSON.stringify(triggerOptions.startRecordingUrlPattern)}`;
  }

  return "immediate";
}

export function matchesConfiguredUrl(
  urlString: string,
  matcher: UrlTriggerMatcher | null
): boolean {
  if (!matcher) {
    return false;
  }

  return matcher(urlString);
}

function buildLocatorExpression(selector: string): string {
  return `page.locator(${JSON.stringify(selector)})`;
}

export function buildRecordedActionCode(action: RecorderAction): string {
  switch (action.type) {
    case "click":
      return `await ${buildLocatorExpression(action.selector)}.click();`;
    case "fill":
      return `await ${buildLocatorExpression(action.selector)}.fill(${JSON.stringify(action.value)});`;
    case "setValue":
      return [
        `await ${buildLocatorExpression(action.selector)}.evaluate((element, nextValue) => {`,
        `  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {`,
        `    return;`,
        `  }`,
        `  element.value = nextValue;`,
        `  element.dispatchEvent(new Event("input", { bubbles: true }));`,
        `  element.dispatchEvent(new Event("change", { bubbles: true }));`,
        `}, ${JSON.stringify(action.value)});`,
      ].join("\n");
    case "setContent":
      return [
        `await ${buildLocatorExpression(action.selector)}.evaluate((element, nextValue) => {`,
        `  if (!(element instanceof HTMLElement)) {`,
        `    return;`,
        `  }`,
        `  element.textContent = nextValue;`,
        `  element.dispatchEvent(new Event("input", { bubbles: true }));`,
        `  element.dispatchEvent(new Event("change", { bubbles: true }));`,
        `}, ${JSON.stringify(action.value)});`,
      ].join("\n");
    case "check":
      return `await ${buildLocatorExpression(action.selector)}.${action.checked ? "check" : "uncheck"}();`;
    case "select":
      return `await ${buildLocatorExpression(action.selector)}.selectOption(${JSON.stringify(
        action.values.length === 1 ? action.values[0] : action.values
      )});`;
    case "press":
      return `await ${buildLocatorExpression(action.selector)}.press(${JSON.stringify(action.key)});`;
    case "navigation":
      return `await page.goto(${JSON.stringify(action.url)});`;
  }
}

function isNavigationTriggerAction(action: RecorderAction): boolean {
  return action.type === "click" || (action.type === "press" && action.key === "Enter");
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
  const pendingDomSnapshots: PendingDomSnapshot[] = [];
  const urlMatcher =
    options.triggerOptions?.startRecordingUrlPattern !== undefined
      ? compileUrlMatcher(options.triggerOptions.startRecordingUrlPattern)
      : null;
  let domCaptureCount = 0;
  let actionCount = 0;
  let started = false;
  let closeRequested = false;
  let closing = false;
  let context: InternalRecorderContext | null = null;
  let currentRecordingEntryUrl = options.entryUrl;
  let lastRecordedUrl = options.entryUrl;
  let pendingNavigationTrigger = false;
  let resolveExit: ((code: number) => void) | null = null;
  let mutationQueue: Promise<void> = Promise.resolve();

  const finishExit = (code: number): void => {
    if (!resolveExit) {
      return;
    }

    const resolve = resolveExit;
    resolveExit = null;
    resolve(code);
  };

  const runInMutationQueue = async <T>(task: () => Promise<T>): Promise<T> => {
    const next = mutationQueue.catch(() => undefined).then(task);
    mutationQueue = next.then(() => undefined, () => undefined);
    return await next;
  };

  const writeCurrentSpec = async (): Promise<void> => {
    await writeFile(options.outputFile, buildRawRecordedSpec(snippets), "utf8");
  };

  const hideStartOverlay = async (): Promise<void> => {
    const activePage = context?.pages().at(-1);
    if (!activePage) {
      return;
    }

    try {
      await activePage.evaluate(() => {
        const maybeHide = (globalThis as { __replayrightHideStartOverlay?: () => void })
          .__replayrightHideStartOverlay;
        maybeHide?.();
      });
    } catch {
      // Ignore overlay cleanup failures during navigations and shutdown.
    }
  };

  const appendSnippet = async (
    snippet: RecorderSnippet,
    markNavigationTrigger = false
  ): Promise<void> => {
    actionCount += 1;
    snippets.push(snippet);
    pendingNavigationTrigger = markNavigationTrigger;
    await writeCurrentSpec();
  };

  const handleRecordedInteraction = async (interaction: RecordedInteraction): Promise<void> => {
    if (!started) {
      return;
    }

    if (interaction.type === "preClick") {
      domCaptureCount += 1;
      const fileName = `.pending-dom-${String(domCaptureCount).padStart(3, "0")}.html`;
      const absolutePath = path.join(options.domSnapshotsDir, fileName);
      await mkdir(options.domSnapshotsDir, { recursive: true });
      await writeFile(absolutePath, sanitizeDomSnapshotHtml(interaction.html), "utf8");
      pendingDomSnapshots.push({ tempAbsolutePath: absolutePath });
      return;
    }

    if (interaction.type === "navigation") {
      const navigationTriggeredByAction = pendingNavigationTrigger;
      pendingNavigationTrigger = false;
      if (!interaction.url || interaction.url === lastRecordedUrl) {
        return;
      }

      lastRecordedUrl = interaction.url;
      await appendSnippet(
        {
          code: buildRecordedActionCode(interaction),
          navigationTriggeredByAction,
        },
        false
      );
      return;
    }

    const snippet: RecorderSnippet = {
      code: buildRecordedActionCode(interaction),
    };

    if (interaction.type === "click" && pendingDomSnapshots.length > 0) {
      const pendingDomSnapshot = pendingDomSnapshots.shift();
      if (pendingDomSnapshot) {
        const fileName = `dom-${String(actionCount + 1).padStart(3, "0")}.html`;
        const finalAbsolutePath = path.join(options.domSnapshotsDir, fileName);
        await rename(pendingDomSnapshot.tempAbsolutePath, finalAbsolutePath);
        snippet.domSnapshotPath = path.posix.join(options.artifactDir, "dom", fileName);
      }
    }

    await appendSnippet(snippet, isNavigationTriggerAction(interaction));
  };

  const closeContext = async (): Promise<void> => {
    if (!context || closing) {
      return;
    }

    closing = true;
    try {
      await mutationQueue.catch(() => undefined);
      await context.close();
    } finally {
      finishExit(0);
    }
  };

  await writeCurrentSpec();

  const exitPromise = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });

  const startRecorder = async (_reason: "manual" | "url" | "immediate"): Promise<void> => {
    if (!context || started) {
      return;
    }

    started = true;
    currentRecordingEntryUrl = context.pages().at(-1)?.url() || options.entryUrl;
    lastRecordedUrl = currentRecordingEntryUrl;
    snippets.push({
      code: `await page.goto(${JSON.stringify(currentRecordingEntryUrl)});`,
    });
    pendingNavigationTrigger = false;
    await writeCurrentSpec();
    await hideStartOverlay();
    stdout.write(`Recording from ${currentRecordingEntryUrl}\n`);
    stdout.write("Recording started. Press s to save, r to restart, a to abandon.\n");
  };

  void (async () => {
    try {
      stdout.write("Replayright recorder configuration:\n");
      stdout.write(`- Entry URL: ${options.entryUrl}\n`);
      stdout.write(`- Start recording: ${describeTriggerMode(options.triggerOptions)}\n`);
      stdout.write("- Actions: record clicks, value changes, and Enter key presses\n");
      stdout.write("- DOM snapshots: save full document HTML before each recorded click\n");

      context = (await chromium.launchPersistentContext(options.userDataDir ?? "", {
        headless: false,
      })) as unknown as InternalRecorderContext;

      await context.exposeBinding(
        "__replayrightRecordInteraction",
        async (_source: unknown, payload: RecordedInteraction) => {
          try {
            await runInMutationQueue(async () => {
              await handleRecordedInteraction(payload);
            });
          } catch (error) {
            const message = error instanceof Error ? error.stack ?? error.message : String(error);
            stdout.write(`Recorder interaction failed: ${message}\n`);
          }
        }
      );

      await context.addInitScript(buildBrowserRecorderScript());

      if (
        options.triggerOptions?.startRecordingManually ||
        options.triggerOptions?.startRecordingUrlPattern
      ) {
        await context.exposeBinding("__replayrightStartRecording", async () => {
          try {
            await runInMutationQueue(async () => {
              await startRecorder("manual");
            });
          } catch (error) {
            const message = error instanceof Error ? error.stack ?? error.message : String(error);
            stdout.write(`Recorder start failed: ${message}\n`);
          }
        });
        await context.addInitScript(buildStartOverlayScript());
      }

      const page = context.pages()[0] ?? (await context.newPage());
      page.on("load", () => {
        if (!started && matchesConfiguredUrl(page.url(), urlMatcher)) {
          void (async () => {
            try {
              await runInMutationQueue(async () => {
                await startRecorder("url");
              });
            } catch (error) {
              const message = error instanceof Error ? error.stack ?? error.message : String(error);
              stdout.write(`Recorder URL trigger failed: ${message}\n`);
            }
          })();
        }
      });

      await page.goto(options.entryUrl);

      if (!options.triggerOptions?.startRecordingManually && !urlMatcher) {
        await startRecorder("immediate");
      } else {
        stdout.write("Replayright is waiting to start recording...\n");
        if (matchesConfiguredUrl(page.url(), urlMatcher)) {
          await startRecorder("url");
        }
      }

      if (closeRequested) {
        await closeContext();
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
