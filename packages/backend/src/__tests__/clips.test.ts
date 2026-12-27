import { describe, expect, it } from "vitest";
import { clipUpdateSchema, exportRequestSchema } from "../exports";

describe("clip updates", () => {
  const ok = (body: unknown) => clipUpdateSchema.safeParse(body).success;

  it("accepts a trim, a title, a shape or a removal on its own", () => {
    expect(ok({ startMs: 1000, endMs: 9000 })).toBe(true);
    expect(ok({ title: "میرا کلپ" })).toBe(true);
    expect(ok({ aspectRatio: "SQUARE_1_1" })).toBe(true);
    expect(ok({ removed: true })).toBe(true);
    // No defaults may leak in: a trim must not also reset the shape.
    expect(clipUpdateSchema.parse({ startMs: 1000, endMs: 9000 })).toEqual({ startMs: 1000, endMs: 9000 });
  });

  it("rejects half a trim, backwards or overlong clips, and empty titles", () => {
    expect(ok({ startMs: 1000 })).toBe(false);
    expect(ok({ startMs: 9000, endMs: 1000 })).toBe(false);
    expect(ok({ startMs: 0, endMs: 200_000 })).toBe(false);
    expect(ok({ title: "   " })).toBe(false);
  });

  it("carries an opening line in the export request", () => {
    const base = { projectId: "p", clipId: "c", format: "MP4" };
    expect(exportRequestSchema.parse({ ...base, intro: { startMs: 100, endMs: 2000 } }).intro).toEqual({ startMs: 100, endMs: 2000 });
    expect(exportRequestSchema.safeParse({ ...base, intro: { startMs: 2000, endMs: 100 } }).success).toBe(false);
  });
});
