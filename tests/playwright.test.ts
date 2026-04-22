import { describe, expect, it } from "vitest";
import {
  buildRecordedActionCode,
  compileUrlMatcher,
  matchesConfiguredUrl,
} from "../src/playwright.js";

describe("buildRecordedActionCode", () => {
  it("builds click, fill, Enter, and select actions from the custom recorder stream", () => {
    expect(buildRecordedActionCode({ type: "click", selector: '[data-testid="send-button"]' })).toBe(
      'await page.locator("[data-testid=\\"send-button\\"]").click();'
    );

    expect(
      buildRecordedActionCode({
        type: "fill",
        selector: '[data-testid="multimodal-input"]',
        value: "chocolate",
      })
    ).toBe(
      'await page.locator("[data-testid=\\"multimodal-input\\"]").fill("chocolate");'
    );

    expect(
      buildRecordedActionCode({
        type: "press",
        selector: '[data-testid="multimodal-input"]',
        key: "Enter",
      })
    ).toBe(
      'await page.locator("[data-testid=\\"multimodal-input\\"]").press("Enter");'
    );

    expect(
      buildRecordedActionCode({
        type: "select",
        selector: 'select[name="workspace"]',
        values: ["personal"],
      })
    ).toBe('await page.locator("select[name=\\"workspace\\"]").selectOption("personal");');
  });

  it("builds generic value setters for non-fillable controls", () => {
    const code = buildRecordedActionCode({
      type: "setValue",
      selector: 'input[type="range"]',
      value: "80",
    });

    expect(code).toContain('await page.locator("input[type=\\"range\\"]").evaluate(');
    expect(code).toContain('element.dispatchEvent(new Event("change", { bubbles: true }));');
    expect(code).toContain('}, "80");');
  });
});

describe("matchesConfiguredUrl", () => {
  it("does not match arbitrary pages when the trigger pattern is empty", () => {
    const matcher = (url: string) => {
      const parsed = new URL(url);
      return parsed.pathname === "/";
    };

    expect(matchesConfiguredUrl("https://example.com/login", matcher)).toBe(false);
    expect(matchesConfiguredUrl("https://example.com/", matcher)).toBe(true);
  });

  it("supports matching a normalized absolute path without a leading slash", async () => {
    const matcher = compileUrlMatcher("^login$");

    expect(matchesConfiguredUrl("https://example.com/login", matcher)).toBe(true);
    expect(matchesConfiguredUrl("https://example.com/admin/login", matcher)).toBe(false);
  });

  it("matches an empty trigger only for the root path", () => {
    const matcher = compileUrlMatcher("");

    expect(matchesConfiguredUrl("https://example.com/", matcher)).toBe(true);
    expect(matchesConfiguredUrl("https://example.com/login", matcher)).toBe(false);
  });
});
