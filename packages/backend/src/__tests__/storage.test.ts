import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { beforeAll, describe, expect, it } from "vitest";

let root: string;
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "cs-storage-"));
  Object.assign(process.env, { DATABASE_URL: "postgresql://unused", SIGNING_SECRET: "test-secret-0123456789", STORAGE_LOCAL_DIR: root, API_PUBLIC_URL: "http://api.test" });
});

describe("local storage driver", () => {
  it("assembles multipart uploads in part order and returns MD5 ETags", async () => {
    const { LocalStorage } = await import("../storage");
    const store = new LocalStorage();
    const key = "ws/w1/proj/p1/m1/source.mp4";
    const uploadId = await store.createMultipart();
    const e2 = await store.writePart(key, uploadId, 2, Readable.from([Buffer.from("world")]));
    const e1 = await store.writePart(key, uploadId, 1, Readable.from([Buffer.from("hello ")]));
    expect(e1).toBe(`"${createHash("md5").update("hello ").digest("hex")}"`);
    await store.completeMultipart(key, uploadId, [{ partNumber: 2, etag: e2 }, { partNumber: 1, etag: e1 }]);
    expect(await fs.readFile(path.join(root, key), "utf8")).toBe("hello world");
    expect(await store.head(key)).toEqual({ size: 11 });
  });

  it("signs URLs that verify only for the same key, operation and expiry", async () => {
    const { LocalStorage, verifyLocal } = await import("../storage");
    const url = new URL(await new LocalStorage().signGet("ws/a/b.mp4", { expiresSec: 60 }));
    expect(url.origin).toBe("http://api.test");
    const exp = Number(url.searchParams.get("exp"));
    const sig = url.searchParams.get("sig")!;
    expect(verifyLocal("get", "ws/a/b.mp4", exp, sig)).toBe(true);
    expect(verifyLocal("get", "ws/a/c.mp4", exp, sig)).toBe(false);
    expect(verifyLocal("put-part", "ws/a/b.mp4", exp, sig)).toBe(false);
    expect(verifyLocal("get", "ws/a/b.mp4", exp + 1, sig)).toBe(false);
    expect(verifyLocal("get", "ws/a/b.mp4", Math.floor(Date.now() / 1000) - 1, sig)).toBe(false);
  });

  it("rejects keys that escape the storage root", async () => {
    const { assertSafeKey, sourceKey } = await import("../storage");
    for (const bad of ["../etc/passwd", "/abs", "a/../../b", "a//b", ""]) expect(() => assertSafeKey(bad)).toThrow();
    // User file names never reach the key, only a sanitised extension.
    expect(sourceKey("w", "p", "m", "../../evil name.MP4")).toBe("ws/w/proj/p/m/source.mp4");
  });
});
