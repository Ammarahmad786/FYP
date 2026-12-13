// Object storage behind one interface. Production uses S3-compatible storage (R2 by default) with
// presigned URLs, so upload bytes go browser → bucket directly. Development uses the local disk,
// with the API playing the bucket: same multipart flow, HMAC-signed URLs, Range requests.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env, repoPath } from "./config";

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface StorageDriver {
  readonly provider: "S3" | "R2" | "LOCAL";
  readonly bucket: string;
  createMultipart(key: string, contentType: string): Promise<string>;
  signPart(key: string, uploadId: string, partNumber: number): Promise<string>;
  completeMultipart(key: string, uploadId: string, parts: CompletedPart[]): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  /**
   * Short-lived GET URL. Browser-facing by default; `internal: true` signs for other backend
   * services (ML service, Remotion) where the bucket's public hostname may not resolve.
   */
  signGet(key: string, opts?: { expiresSec?: number; downloadName?: string; internal?: boolean }): Promise<string>;
  /** Short-lived PUT URL for one whole object, for backend services (the ML service's outputs). */
  signPut(key: string, contentType: string, opts?: { expiresSec?: number }): Promise<string>;
  put(key: string, body: Buffer | string, contentType: string): Promise<void>;
  putFile(key: string, filePath: string, contentType: string): Promise<void>;
  /** Makes the object available as a local file and returns its path (no copy for the local driver). */
  toLocalFile(key: string, scratchDir: string): Promise<string>;
  head(key: string): Promise<{ size: number } | null>;
  delete(key: string): Promise<void>;
}

const PART_URL_TTL = 60 * 60;
const GET_URL_TTL = 6 * 60 * 60;

// ── Local disk ────────────────────────────────────────────────────────────────────────────────

export type LocalOp = "get" | "put-part" | "put";

export function signLocal(op: LocalOp, key: string, expires: number, extra = ""): string {
  return createHmac("sha256", env().SIGNING_SECRET).update(`${op}\n${key}\n${expires}\n${extra}`).digest("base64url");
}

export function verifyLocal(op: LocalOp, key: string, expires: number, sig: string, extra = ""): boolean {
  if (!Number.isFinite(expires) || expires < Date.now() / 1000) return false;
  const expected = Buffer.from(signLocal(op, key, expires, extra));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Rejects keys that could escape the storage root. */
export function assertSafeKey(key: string): void {
  if (!key || key.startsWith("/") || key.split("/").some((s) => s === ".." || s === "." || s === "")) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
}

export class LocalStorage implements StorageDriver {
  readonly provider = "LOCAL" as const;
  readonly bucket = "local";
  readonly root = repoPath(env().STORAGE_LOCAL_DIR);

  pathFor(key: string): string {
    assertSafeKey(key);
    return path.join(this.root, key);
  }

  partPath(key: string, uploadId: string, partNumber: number): string {
    return path.join(this.root, ".multipart", uploadId, String(partNumber));
  }

  private url(route: string, key: string, params: Record<string, string>): string {
    const q = new URLSearchParams(params).toString();
    return `${env().API_PUBLIC_URL}/v1/storage/${route}/${key.split("/").map(encodeURIComponent).join("/")}?${q}`;
  }

  async createMultipart(): Promise<string> {
    const uploadId = createHash("sha256").update(`${Date.now()}-${Math.random()}`).digest("hex").slice(0, 24);
    await fs.mkdir(path.join(this.root, ".multipart", uploadId), { recursive: true });
    return uploadId;
  }

  async signPart(key: string, uploadId: string, partNumber: number): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + PART_URL_TTL;
    const extra = `${uploadId}:${partNumber}`;
    return this.url("part", key, { uploadId, partNumber: String(partNumber), exp: String(exp), sig: signLocal("put-part", key, exp, extra) });
  }

  /** Called by the API's PUT handler. Returns the part's ETag (MD5, like S3). */
  async writePart(key: string, uploadId: string, partNumber: number, body: Readable): Promise<string> {
    if (!/^[a-f0-9]{24}$/.test(uploadId)) throw new Error("Bad uploadId");
    const file = this.partPath(key, uploadId, partNumber);
    const md5 = createHash("md5");
    body.on("data", (c: Buffer) => md5.update(c));
    await pipeline(body, createWriteStream(file));
    return `"${md5.digest("hex")}"`;
  }

  async completeMultipart(key: string, uploadId: string, parts: CompletedPart[]): Promise<void> {
    const dest = this.pathFor(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const out = createWriteStream(dest);
    for (const p of [...parts].sort((a, b) => a.partNumber - b.partNumber)) {
      await pipeline(createReadStream(this.partPath(key, uploadId, p.partNumber)), out, { end: false });
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    await fs.rm(path.join(this.root, ".multipart", uploadId), { recursive: true, force: true });
  }

  async abortMultipart(_key: string, uploadId: string): Promise<void> {
    await fs.rm(path.join(this.root, ".multipart", uploadId), { recursive: true, force: true });
  }

  async signGet(key: string, opts: { expiresSec?: number; downloadName?: string; internal?: boolean } = {}): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + (opts.expiresSec ?? GET_URL_TTL);
    const params: Record<string, string> = { exp: String(exp), sig: signLocal("get", key, exp, opts.downloadName ?? "") };
    if (opts.downloadName) params.dl = opts.downloadName;
    return this.url("file", key, params);
  }

  async signPut(key: string, _contentType: string, opts: { expiresSec?: number } = {}): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + (opts.expiresSec ?? GET_URL_TTL);
    return this.url("object", key, { exp: String(exp), sig: signLocal("put", key, exp) });
  }

  /** Called by the API's PUT handler for a signed whole-object upload. */
  async writeObject(key: string, body: Readable): Promise<void> {
    const dest = this.pathFor(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await pipeline(body, createWriteStream(dest));
  }

  async put(key: string, body: Buffer | string): Promise<void> {
    const dest = this.pathFor(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, body);
  }

  async putFile(key: string, filePath: string): Promise<void> {
    const dest = this.pathFor(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(filePath, dest);
  }

  async toLocalFile(key: string): Promise<string> {
    return this.pathFor(key);
  }

  async head(key: string): Promise<{ size: number } | null> {
    try {
      const st = await fs.stat(this.pathFor(key));
      return { size: st.size };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.pathFor(key), { force: true });
  }
}

// ── S3 / R2 ───────────────────────────────────────────────────────────────────────────────────

export class S3Storage implements StorageDriver {
  readonly provider: "S3" | "R2";
  readonly bucket: string;
  private readonly client: S3Client;
  /** Signs browser-facing URLs. Differs from `client` only when S3_PUBLIC_ENDPOINT is set (e.g. MinIO in Compose). */
  private readonly publicClient: S3Client;

  constructor() {
    const e = env();
    if (!e.S3_BUCKET) throw new Error("S3_BUCKET is required when STORAGE_DRIVER=s3");
    this.bucket = e.S3_BUCKET;
    this.provider = e.S3_ENDPOINT.includes("r2.cloudflarestorage.com") ? "R2" : "S3";
    const make = (endpoint: string) =>
      new S3Client({
        region: e.S3_REGION,
        endpoint: endpoint || undefined,
        forcePathStyle: !!endpoint && !endpoint.includes("r2.cloudflarestorage.com"),
        credentials: e.S3_ACCESS_KEY_ID ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY } : undefined,
        // Otherwise the SDK bakes a CRC32 of an *empty* body into presigned part URLs, and every
        // real browser upload fails with BadDigest. Checksums are added only where an API requires them.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
    this.client = make(e.S3_ENDPOINT);
    this.publicClient = e.S3_PUBLIC_ENDPOINT ? make(e.S3_PUBLIC_ENDPOINT) : this.client;
  }

  /**
   * Development/Compose convenience (S3_AUTO_CREATE_BUCKET=true): creates the bucket and a CORS rule
   * letting browsers PUT parts and read the ETag. Production buckets are provisioned explicitly.
   */
  async ensureBucket(origins: string[]): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: this.bucket,
        CORSConfiguration: {
          CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ["GET", "HEAD", "PUT"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag", "Content-Range"], MaxAgeSeconds: 3600 }],
        },
      }),
    );
  }

  async createMultipart(key: string, contentType: string): Promise<string> {
    const res = await this.client.send(new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }));
    return res.UploadId!;
  }

  signPart(key: string, uploadId: string, partNumber: number): Promise<string> {
    return getSignedUrl(this.publicClient, new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), {
      expiresIn: PART_URL_TTL,
    });
  }

  async completeMultipart(key: string, uploadId: string, parts: CompletedPart[]): Promise<void> {
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: [...parts].sort((a, b) => a.partNumber - b.partNumber).map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
      }),
    );
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }));
  }

  signGet(key: string, opts: { expiresSec?: number; downloadName?: string; internal?: boolean } = {}): Promise<string> {
    return getSignedUrl(
      opts.internal ? this.client : this.publicClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: opts.downloadName ? `attachment; filename="${opts.downloadName.replace(/"/g, "")}"` : undefined,
      }),
      { expiresIn: opts.expiresSec ?? GET_URL_TTL },
    );
  }

  signPut(key: string, contentType: string, opts: { expiresSec?: number } = {}): Promise<string> {
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), { expiresIn: opts.expiresSec ?? GET_URL_TTL });
  }

  async put(key: string, body: Buffer | string, contentType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  async putFile(key: string, filePath: string, contentType: string): Promise<void> {
    const { size } = await fs.stat(filePath);
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: createReadStream(filePath), ContentType: contentType, ContentLength: size }),
    );
  }

  async toLocalFile(key: string, scratchDir: string): Promise<string> {
    const dest = path.join(scratchDir, key.replace(/\//g, "_"));
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await pipeline(res.Body as Readable, createWriteStream(dest));
    return dest;
  }

  async head(key: string): Promise<{ size: number } | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: res.ContentLength ?? 0 };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

let driver: StorageDriver | null = null;

export function storage(): StorageDriver {
  driver ??= env().STORAGE_DRIVER === "s3" ? new S3Storage() : new LocalStorage();
  return driver;
}

// ── Key layout ────────────────────────────────────────────────────────────────────────────────
// ws/{workspaceId}/proj/{projectId}/{sourceMediaId}/source.{ext}; derivatives sit next to the source.
// Keys never contain user-supplied names.

export function sourceKey(workspaceId: string, projectId: string, mediaId: string, fileName: string): string {
  const ext = (path.extname(fileName).slice(1).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin").slice(0, 8);
  return `ws/${workspaceId}/proj/${projectId}/${mediaId}/source.${ext}`;
}

export function derivedKey(sourceKey: string, name: string): string {
  return `${path.posix.dirname(sourceKey)}/${name}`;
}
