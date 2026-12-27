import { describe, expect, it } from "vitest";
import { safeNext } from "../auth";

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/studio/abc?clip=1#x")).toBe("/studio/abc?clip=1#x");
  });
  it("refuses anything that would leave the site", () => {
    for (const next of ["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)", "", null]) expect(safeNext(next)).toBe("/dashboard");
  });
});
