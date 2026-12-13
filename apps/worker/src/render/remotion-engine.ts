import os from "node:os";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import type { CaptionedVideoProps } from "./remotion/CaptionedVideo";

let serveUrl: Promise<string> | null = null;

/** Bundles the composition once per worker process; every render reuses it. */
function getBundle(): Promise<string> {
  serveUrl ??= bundle({ entryPoint: fileURLToPath(new URL("./remotion/index.ts", import.meta.url)) });
  return serveUrl;
}

export async function renderWithRemotion(props: CaptionedVideoProps, outFile: string, onProgress: (p: number) => void): Promise<void> {
  const url = await getBundle();
  const composition = await selectComposition({ serveUrl: url, id: "CaptionedVideo", inputProps: props });
  await renderMedia({
    composition,
    serveUrl: url,
    codec: "h264",
    crf: 20,
    outputLocation: outFile,
    inputProps: props,
    concurrency: Math.max(1, Math.floor(os.cpus().length / 2)),
    onProgress: ({ progress }) => onProgress(progress),
  });
}
