import { z } from "zod";
import type { Treatment } from "@creatorsync/core/treatment";
import { prisma, type MediaFile } from "@creatorsync/db";

export const treatmentSchema = z.object({
  background: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("none") }),
    z.object({ kind: z.literal("blur") }),
    z.object({ kind: z.literal("color"), color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #22C55E") }),
    z.object({ kind: z.literal("image"), assetId: z.string().min(1).max(64) }),
  ]),
  sound: z.enum(["all", "speech", "music"]),
});

/** Kept in Project.editorSettings.treatment. */
export interface ActiveTreatment extends Treatment {
  mediaId: string;
  proxyId: string | null;
}

export const activeTreatment = (editorSettings: unknown): ActiveTreatment | null => (editorSettings as { treatment?: ActiveTreatment } | null)?.treatment ?? null;

/** Changes only the `treatment` key, so it can't undo another change to the settings. */
export async function setTreatment(projectId: string, treatment: ActiveTreatment | null) {
  if (treatment) await prisma.$executeRaw`UPDATE "Project" SET "editorSettings" = "editorSettings" || ${JSON.stringify({ treatment })}::jsonb WHERE id = ${projectId}`;
  else await prisma.$executeRaw`UPDATE "Project" SET "editorSettings" = "editorSettings" - 'treatment' WHERE id = ${projectId}`;
}

/** The files that stand in for the project's source, or null to use the original. */
export async function treatedMedia(editorSettings: unknown): Promise<{ source: MediaFile; proxy: MediaFile | null } | null> {
  const t = activeTreatment(editorSettings);
  if (!t) return null;
  const files = await prisma.mediaFile.findMany({ where: { id: { in: [t.mediaId, ...(t.proxyId ? [t.proxyId] : [])] }, status: "READY", deletedAt: null } });
  const source = files.find((f) => f.id === t.mediaId);
  return source ? { source, proxy: files.find((f) => f.id === t.proxyId) ?? null } : null;
}
