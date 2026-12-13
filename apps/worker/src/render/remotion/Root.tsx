import { Composition, type CalculateMetadataFunction } from "remotion";
import { CaptionedVideo, type CaptionedVideoProps } from "./CaptionedVideo";

const calculateMetadata: CalculateMetadataFunction<CaptionedVideoProps> = ({ props }) => {
  const totalMs = props.keep.reduce((s, k) => s + (k.endMs - k.startMs), 0);
  return { durationInFrames: Math.max(1, Math.round((totalMs / 1000) * props.fps)), fps: props.fps, width: props.width, height: props.height };
};

export function Root() {
  return (
    <Composition
      id="CaptionedVideo"
      component={CaptionedVideo}
      durationInFrames={1}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={{ videoUrl: "", source: { width: 1920, height: 1080 }, keep: [], words: [], style: null, keyframes: [], panels: null, watermark: null, width: 1080, height: 1920, fps: 30 }}
      calculateMetadata={calculateMetadata}
    />
  );
}
