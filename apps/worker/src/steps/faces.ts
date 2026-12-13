import { storage } from "@creatorsync/backend/storage";
import type { FaceSample } from "@creatorsync/core/reframe";
import { getDerived, getSource, saveDerived } from "../lib/media";
import { callMl } from "../lib/ml";
import type { StepHandler } from "../lib/step";

interface MlFaces {
  width: number;
  height: number;
  fps: number;
  sample_fps: number;
  detector: string;
  samples: { t_ms: number; faces: FaceSample["faces"] }[];
}

/** Raw face detections stored as JSON; finalize_ingest turns them into tracks once words exist. */
export interface FaceTracksFile {
  version: 1;
  detector: string;
  sampleFps: number;
  samples: FaceSample[];
}

export const trackFaces: StepHandler = async ({ data, progress, log }) => {
  const source = await getSource(data.mediaFileId);
  // The 720p proxy is plenty for detection and far cheaper to decode than a 4K source.
  const input = (await getDerived(source.id, "PROXY")) ?? source;
  if (!source.width) return { skipped: "audio-only source" };

  const url = await storage().signGet(input.storageKey, { expiresSec: 3600, internal: true });
  const r = await callMl<MlFaces>("/v1/faces", { video_url: url, sample_fps: 5, max_side: 640 }, (p) => progress(p * 0.95));
  const samples: FaceSample[] = r.samples.map((s) => ({ tMs: s.t_ms, faces: s.faces }));
  const withFaces = samples.filter((s) => s.faces.length).length;
  log(`${r.detector}: ${samples.length} samples, faces in ${withFaces}`);

  const file: FaceTracksFile = { version: 1, detector: r.detector, sampleFps: r.sample_fps, samples };
  await saveDerived(source, "FACE_TRACKS", "faces.json", { data: JSON.stringify(file) }, "application/json");
  progress(1);
  return { samples: samples.length, samplesWithFaces: withFaces, detector: r.detector };
};
