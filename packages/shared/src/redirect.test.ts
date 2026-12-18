import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "./redirect";

describe("safeRedirectPath", () => {
  it("keeps same-origin paths with query and hash", () => {
    expect(safeRedirectPath("/spaces/abc?tab=map#top")).toBe("/spaces/abc?tab=map#top");
  });

  it.each([
    [undefined],
    [null],
    [""],
    ["today"],
    ["https://evil.com"],
    ["//evil.com"],
    ["/\\evil.com"],
    ["/\tevil"],
    ["javascript:alert(1)"],
    ["/" + "a".repeat(600)],
  ])("falls back for %j", (input) => {
    expect(safeRedirectPath(input)).toBe("/today");
  });

  it("uses a custom fallback", () => {
    expect(safeRedirectPath("//x", "/onboarding")).toBe("/onboarding");
  });
});
