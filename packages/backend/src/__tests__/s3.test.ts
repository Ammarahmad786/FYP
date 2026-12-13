import { describe, expect, it } from "vitest";

// Opt-in: runs against any S3-compatible server, e.g.
//   docker run -p 19000:9000 -e RUSTFS_ACCESS_KEY=creatorsync -e RUSTFS_SECRET_KEY=creatorsync-secret rustfs/rustfs:1.0.4
//   S3_TEST_ENDPOINT=http://localhost:19000 npm test -w @creatorsync/backend
const endpoint = process.env.S3_TEST_ENDPOINT;
const ORIGIN = "http://localhost:3000";

describe.skipIf(!endpoint)("S3 driver against a real S3-compatible server", () => {
  it("bootstraps the bucket and runs the browser multipart flow with CORS", async () => {
    Object.assign(process.env, {
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: endpoint,
      S3_BUCKET: `cs-test-${Date.now()}`,
      S3_REGION: "us-east-1",
      S3_ACCESS_KEY_ID: process.env.S3_TEST_ACCESS_KEY ?? "creatorsync",
      S3_SECRET_ACCESS_KEY: process.env.S3_TEST_SECRET_KEY ?? "creatorsync-secret",
    });
    const { S3Storage } = await import("../storage");
    const store = new S3Storage();
    await store.ensureBucket([ORIGIN]);
    await store.ensureBucket([ORIGIN]); // idempotent

    const key = "ws/w/proj/p/m/source.mp4";
    const uploadId = await store.createMultipart(key, "video/mp4");
    const partA = Buffer.alloc(5 * 1024 * 1024, 1); // S3 minimum for every part but the last
    const partB = Buffer.from("tail");
    const parts = [];
    for (const [n, body] of [partA, partB].entries()) {
      const url = await store.signPart(key, uploadId, n + 1);
      // CORS preflight as a browser would send it.
      const pre = await fetch(url, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "PUT" } });
      expect(pre.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      const res = await fetch(url, { method: "PUT", body, headers: { Origin: ORIGIN } });
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-expose-headers") ?? "").toMatch(/etag/i);
      parts.push({ partNumber: n + 1, etag: res.headers.get("etag")! });
    }
    await store.completeMultipart(key, uploadId, parts);
    expect(await store.head(key)).toEqual({ size: partA.length + partB.length });

    const get = await fetch(await store.signGet(key), { headers: { Range: "bytes=-4" } });
    expect(get.status).toBe(206);
    expect(await get.text()).toBe("tail");
  }, 30_000);
});
