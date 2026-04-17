import { describe, expect, it } from "vitest";
import { sanitizeRecordingName } from "../src/naming.js";

describe("sanitizeRecordingName", () => {
  it("converts spacing and casing into git-safe slugs", () => {
    expect(sanitizeRecordingName("PR-514 Login Flow")).toBe("pr-514-login-flow");
  });

  it("removes punctuation that is unsafe for branch naming", () => {
    expect(sanitizeRecordingName("  Release: smoke / path  ")).toBe("release-smoke-path");
  });
});
