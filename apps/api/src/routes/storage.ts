// Local storage driver endpoints: the API plays the bucket in development. Every request carries
// an HMAC signature from the storage driver; there is no session auth here, like presigned S3 URLs.

import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply } from "fastify";
import { LocalStorage, storage, verifyLocal } from "@creatorsync/backend/storage";

const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".srt": "application/x-subrip",
  ".vtt": "text/vtt",
  ".ass": "text/x-ssa",
  ".txt": "text/plain; charset=utf-8",
};

interface SignedQuery {
  exp: string;
  sig: string;
  dl?: string;
  uploadId?: string;
  partNumber?: string;
}

export async function storageRoutes(app: FastifyInstance) {
  const store = storage();
  if (!(store instanceof LocalStorage)) return;

  // Upload parts arrive as raw bytes; hand the stream through untouched.
  app.addContentTypeParser("*", (_req, payload, done) => done(null, payload));

  app.put<{ Params: { "*": string }; Querystring: SignedQuery }>("/v1/storage/part/*", { bodyLimit: 6 * 1024 ** 3 }, async (req, reply) => {
    const key = req.params["*"];
    const { exp, sig, uploadId = "", partNumber = "" } = req.query;
    if (!verifyLocal("put-part", key, Number(exp), sig, `${uploadId}:${partNumber}`)) return reply.code(403).send({ error: "Bad signature" });
    const etag = await store.writePart(key, uploadId, Number(partNumber), req.body as Readable);
    return reply.header("ETag", etag).code(200).send();
  });

  // Whole-object uploads from backend services (e.g. the ML service's lip-synced video).
  app.put<{ Params: { "*": string }; Querystring: SignedQuery }>("/v1/storage/object/*", { bodyLimit: 20 * 1024 ** 3 }, async (req, reply) => {
    const key = req.params["*"];
    if (!verifyLocal("put", key, Number(req.query.exp), req.query.sig)) return reply.code(403).send({ error: "Bad signature" });
    await store.writeObject(key, req.body as Readable);
    return reply.code(200).send();
  });

  app.route<{ Params: { "*": string }; Querystring: SignedQuery }>({
    method: ["GET", "HEAD"],
    url: "/v1/storage/file/*",
    handler: async (req, reply) => {
      const key = req.params["*"];
      const { exp, sig, dl } = req.query;
      if (!verifyLocal("get", key, Number(exp), sig, dl ?? "")) return reply.code(403).send({ error: "Bad signature" });
      return serveFile(reply, store.pathFor(key), req.headers.range, dl, req.method === "HEAD");
    },
  });
}

/** Static file with single-range support, which <video> needs for seeking. */
async function serveFile(reply: FastifyReply, file: string, range: string | undefined, downloadName: string | undefined, headOnly: boolean) {
  let size: number;
  try {
    size = (await fs.stat(file)).size;
  } catch {
    return reply.code(404).send({ error: "Not found" });
  }
  reply.header("Accept-Ranges", "bytes").header("Content-Type", MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream");
  reply.header("Cache-Control", "private, max-age=3600");
  if (downloadName) reply.header("Content-Disposition", `attachment; filename="${downloadName.replace(/["\\\r\n]/g, "")}"`);

  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
    reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).header("Content-Length", end - start + 1);
    return headOnly ? reply.send() : reply.send(createReadStream(file, { start, end }));
  }
  reply.header("Content-Length", size);
  return headOnly ? reply.send() : reply.send(createReadStream(file));
}
