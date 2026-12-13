// Dev CLI that uploads a file the way the browser does: init → sign parts → parallel PUTs → complete.
// Usage: npm run upload -w @creatorsync/api -- path/to/video.mp4 ["Project name"]

import { open, stat } from "node:fs/promises";
import path from "node:path";

const API = process.env.API_PUBLIC_URL ?? "http://localhost:4000";
const PARALLEL = 4;

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${url}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

const [file, name] = process.argv.slice(2);
if (!file) throw new Error("Usage: upload <file> [project name]");
const { size } = await stat(file);
const ext = path.extname(file).toLowerCase();
const mimeType = ext === ".mp3" ? "audio/mpeg" : ext === ".wav" ? "audio/wav" : ext === ".mov" ? "video/quicktime" : "video/mp4";

const init = await call<{ projectId: string; mediaId: string; partSize: number; partCount: number }>("POST", "/v1/uploads", { fileName: path.basename(file), size, mimeType, projectName: name });
console.log(`project ${init.projectId}: ${init.partCount} part(s) of ${(init.partSize / 1024 ** 2).toFixed(0)} MB`);

const { urls } = await call<{ urls: { partNumber: number; url: string }[] }>("POST", `/v1/uploads/${init.mediaId}/parts`, {
  partNumbers: Array.from({ length: init.partCount }, (_, i) => i + 1),
});
const fh = await open(file);
const parts: { partNumber: number; etag: string }[] = [];
const queue = [...urls];
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const start = (next.partNumber - 1) * init.partSize;
      const length = Math.min(init.partSize, size - start);
      const buf = Buffer.alloc(length);
      await fh.read(buf, 0, length, start);
      const res = await fetch(next.url, { method: "PUT", body: buf });
      if (!res.ok) throw new Error(`part ${next.partNumber} → ${res.status}`);
      parts.push({ partNumber: next.partNumber, etag: res.headers.get("etag")! });
      console.log(`  part ${next.partNumber}/${init.partCount} ✓`);
    }
  }),
);
await fh.close();

const done = await call<{ projectId: string; jobId: string }>("POST", `/v1/uploads/${init.mediaId}/complete`, { parts });
console.log(`uploaded; ingest flow ${done.jobId} queued`);
console.log(done.projectId);
