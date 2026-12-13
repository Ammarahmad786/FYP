// Client for services/ml. Responses are NDJSON: progress lines, then one result or error line.

import { UnrecoverableError } from "bullmq";
import { env } from "@creatorsync/backend/config";

export async function callMl<T>(path: string, body: unknown, onProgress?: (p: number) => void): Promise<T> {
  const res = await fetch(`${env().ML_SERVICE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    // 4xx means the request itself is wrong; retrying won't help.
    if (res.status >= 400 && res.status < 500) throw new UnrecoverableError(`ML ${path} ${res.status}: ${text}`);
    throw new Error(`ML ${path} ${res.status}: ${text}`);
  }

  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as { progress?: number; result?: T; error?: string; retryable?: boolean };
      if (msg.progress !== undefined) onProgress?.(msg.progress);
      if (msg.error !== undefined) throw msg.retryable ? new Error(`ML ${path}: ${msg.error}`) : new UnrecoverableError(`ML ${path}: ${msg.error}`);
      if (msg.result !== undefined) return msg.result;
    }
  }
  throw new Error(`ML ${path}: stream ended without a result`);
}
