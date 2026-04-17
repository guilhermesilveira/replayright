import { describe, expect, it } from "vitest";
import { sanitizeDomSnapshotHtml } from "../src/dom-sanitize.js";

describe("sanitizeDomSnapshotHtml", () => {
  it("clears password input values", () => {
    const html =
      '<html><body><input type="password" name="password" value="super-secret"></body></html>';

    const sanitized = sanitizeDomSnapshotHtml(html);

    expect(sanitized).toContain('type="password"');
    expect(sanitized).toContain('value=""');
    expect(sanitized).toContain('data-replayright-redacted="password"');
    expect(sanitized).not.toContain("super-secret");
  });

  it("adds an empty value attribute when the password field had none", () => {
    const html = '<html><body><input name="password" type="password"></body></html>';

    const sanitized = sanitizeDomSnapshotHtml(html);

    expect(sanitized).toContain('value=""');
    expect(sanitized).toContain('data-replayright-redacted="password"');
  });

  it("does not touch non-password inputs", () => {
    const html = '<html><body><input type="email" value="person@example.com"></body></html>';

    expect(sanitizeDomSnapshotHtml(html)).toBe(html);
  });
});
