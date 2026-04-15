import { describe, expect, it } from "vitest";
import { getRecordingBranchName, sanitizeRecordingName } from "../src/naming.js";

describe("sanitizeRecordingName", () => {
  it("converts spacing and casing into git-safe slugs", () => {
    expect(sanitizeRecordingName("PR-514 Login Flow")).toBe("pr-514-login-flow");
  });

  it("removes punctuation that is unsafe for branch naming", () => {
    expect(sanitizeRecordingName("  Release: smoke / path  ")).toBe("release-smoke-path");
  });
});

describe("getRecordingBranchName", () => {
  it("builds the branch namespace deterministically", () => {
    expect(getRecordingBranchName("PR-514")).toBe("recordings/pr-514");
  });
});
