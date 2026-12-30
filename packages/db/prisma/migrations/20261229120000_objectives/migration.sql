-- 2:3 video shape, and AVI, MKV and WebM exports.
ALTER TYPE "AspectRatio" ADD VALUE 'PORTRAIT_2_3';
ALTER TYPE "ExportFormat" ADD VALUE 'AVI';
ALTER TYPE "ExportFormat" ADD VALUE 'MKV';
ALTER TYPE "ExportFormat" ADD VALUE 'WEBM';

-- Background removal and speech separation: files derived from a project's source video.
ALTER TYPE "MediaKind" ADD VALUE 'MATTE';
ALTER TYPE "MediaKind" ADD VALUE 'STEM';
ALTER TYPE "MediaKind" ADD VALUE 'TREATED';
ALTER TYPE "MediaKind" ADD VALUE 'TREATED_PROXY';
ALTER TYPE "JobType" ADD VALUE 'TREAT';
