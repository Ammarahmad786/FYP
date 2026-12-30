// Background removal and speech separation (core/treatment). The slow parts, the matte and the two
// sound tracks, are made once per source video and kept; changing the colour or picture afterwards
// only takes a quick FFmpeg pass.

import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { derivedKey, storage } from "@creatorsync/backend/storage";
import { setTreatment } from "@creatorsync/backend/treatment";
import { treatmentKey } from "@creatorsync/core/treatment";
import { prisma, type MediaFile } from "@creatorsync/db";
import { ffmpeg, ffprobe } from "../lib/ffmpeg";
import { getDerived, getSource, probeFields, saveDerived } from "../lib/media";
import { callMl } from "../lib/ml";
import type { StepHandler } from "../lib/step";
import { buildTreatArgs } from "../render/treat-plan";
import { makeProxy } from "./media";

const SIGN = { expiresSec: 6 * 3600, internal: true } as const;

export const treatSource: StepHandler = async ({ data, scratch, progress, log }) => {
  const treatment = data.treatment;
  if (!treatment) throw new UnrecoverableError("treat_source needs its settings");
  const source = await getSource(data.mediaFileId);
  const store = storage();
  const durationMs = source.durationMs!;
  const hasVideo = !!source.width && !!source.height;
  const { background, sound } = treatment;
  if (background.kind !== "none" && !hasVideo) throw new UnrecoverableError("This project has no picture");
  if (sound !== "all" && !source.audioCodec) throw new UnrecoverableError("This project has no sound");

  const existing = (name: string) => prisma.mediaFile.findFirst({ where: { storageKey: derivedKey(source.storageKey, name), status: "READY", deletedAt: null } });
  const file = await store.toLocalFile(source.storageKey, scratch);
  const both = background.kind !== "none" && sound !== "all";

  let matte: MediaFile | null = null;
  if (background.kind !== "none") {
    matte = await existing("matte.mp4");
    if (!matte) {
      // The preview copy is upright and small, and has the source's frame times.
      const proxy = await getDerived(source.id, "PROXY");
      if (!proxy) throw new UnrecoverableError("The preview of this video isn't ready yet");
      const key = derivedKey(source.storageKey, "matte.mp4");
      const r = await callMl<{ frames: number; person_share: number }>("/v1/matte", { video_url: await store.signGet(proxy.storageKey, SIGN), output_url: await store.signPut(key, "video/mp4", { expiresSec: SIGN.expiresSec }) }, (p) => progress(p * (both ? 0.4 : 0.75)));
      log(`matte: ${r.frames} frames, people fill ${(r.person_share * 100).toFixed(1)}%`);
      if (r.person_share < 0.005) {
        await store.delete(key);
        throw new UnrecoverableError("No person was found in this video, so there is no background to remove");
      }
      matte = await register(source, "MATTE", key, "video/mp4");
    }
  }

  if (sound !== "all" && !((await existing("speech.flac")) && (await existing("music.flac")))) {
    const flac = path.join(scratch, "full.flac");
    await ffmpeg(["-i", file, "-vn", "-ac", "2", "-ar", "44100", "-c:a", "flac", flac]);
    const tmp = derivedKey(source.storageKey, "full.flac");
    await store.putFile(tmp, flac, "audio/flac");
    const keys = { speech: derivedKey(source.storageKey, "speech.flac"), music: derivedKey(source.storageKey, "music.flac") };
    try {
      const r = await callMl<{ speech_rms: number; music_rms: number }>(
        "/v1/separate",
        { audio_url: await store.signGet(tmp, SIGN), speech_url: await store.signPut(keys.speech, "audio/flac", { expiresSec: SIGN.expiresSec }), music_url: await store.signPut(keys.music, "audio/flac", { expiresSec: SIGN.expiresSec }) },
        (p) => progress((both ? 0.4 : 0) + p * (both ? 0.35 : 0.75)),
      );
      log(`separated: speech level ${r.speech_rms}, the rest ${r.music_rms}`);
    } finally {
      await store.delete(tmp);
    }
    await register(source, "STEM", keys.speech, "audio/flac");
    await register(source, "STEM", keys.music, "audio/flac");
  }

  const name = `treated/${treatmentKey(treatment)}`;
  const ext = hasVideo ? "mp4" : "flac";
  let treated = await existing(`${name}.${ext}`);
  let proxy = hasVideo ? await existing(`${name}-proxy.mp4`) : null;
  if (!treated || (hasVideo && !proxy)) {
    const soundFile = sound === "all" ? undefined : await store.toLocalFile(derivedKey(source.storageKey, `${sound}.flac`), scratch);
    const out = path.join(scratch, `treated.${ext}`);
    if (!hasVideo) await ffmpeg(["-i", soundFile!, "-c:a", "flac", out]);
    else {
      let image: string | undefined;
      if (background.kind === "image") {
        const asset = await prisma.mediaFile.findFirst({ where: { id: background.assetId, projectId: source.projectId, kind: "IMAGE", status: "READY", deletedAt: null } });
        if (!asset) throw new UnrecoverableError("The background picture has been deleted");
        image = await store.toLocalFile(asset.storageKey, scratch);
      }
      await ffmpeg(
        buildTreatArgs({ source: file, width: source.width!, height: source.height!, durationMs, background, matte: matte ? await store.toLocalFile(matte.storageKey, scratch) : undefined, image, sound: soundFile, hasAudio: !!source.audioCodec, outFile: out }),
        { durationMs, onProgress: (p) => progress(0.75 + p * 0.15) },
      );
    }
    const probe = await ffprobe(out);
    treated = await saveDerived(source, "TREATED", `${name}.${ext}`, { file: out }, hasVideo ? "video/mp4" : "audio/flac", probeFields(probe));
    if (hasVideo) {
      const small = path.join(scratch, "treated-proxy.mp4");
      await makeProxy(out, probe, small, (p) => progress(0.9 + p * 0.09));
      proxy = await saveDerived(source, "TREATED_PROXY", `${name}-proxy.mp4`, { file: small }, "video/mp4", probeFields(await ffprobe(small)));
    }
  }
  await setTreatment(data.projectId, { ...treatment, mediaId: treated.id, proxyId: proxy?.id ?? null });
  progress(1);
  return { mediaId: treated.id };
};

/** Records a file the ML service uploaded straight to storage. */
async function register(source: MediaFile, kind: "MATTE" | "STEM", key: string, mimeType: string): Promise<MediaFile> {
  const store = storage();
  const head = await store.head(key);
  if (!head) throw new Error(`${key} was not uploaded`);
  const row = { workspaceId: source.workspaceId, projectId: source.projectId, parentId: source.id, kind, status: "READY" as const, storageProvider: store.provider, bucket: store.bucket, storageKey: key, mimeType, sizeBytes: BigInt(head.size), durationMs: source.durationMs };
  return prisma.mediaFile.upsert({ where: { storageKey: key }, create: row, update: row });
}
