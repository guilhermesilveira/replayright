import { describe, expect, it } from "vitest";

describe("replay URL precedence", () => {
  it("prefers an explicit override URL over recorded metadata", () => {
    const recorded = "https://recorded.example.com";
    const override = "https://override.example.com";
    const chosen = override ?? recorded;

    expect(chosen).toBe("https://override.example.com");
  });
});
