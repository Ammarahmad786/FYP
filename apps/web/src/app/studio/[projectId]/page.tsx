import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Studio } from "@/components/studio/studio";
import { ProcessingView } from "@/components/studio/processing-view";
import { StudioSkeleton } from "@/components/studio/studio-skeleton";
import { fetchProject } from "@/lib/api";
import { getProject } from "@/lib/mock/projects";

type Props = PageProps<"/studio/[projectId]">;

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { projectId } = await props.params;
  return { title: getProject(projectId)?.name ?? "Studio" };
}

// The editor chrome prerenders as a static shell; the project (per-user data from the API, or a
// bundled sample) streams in behind the Suspense boundary.
export default function StudioPage(props: Props) {
  return (
    <Suspense fallback={<StudioSkeleton />}>
      <StudioLoader params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function StudioLoader({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const { projectId } = await params;
  // "Open in editor" on a Clipper card links here with the clip to select.
  const { clip } = await searchParams;
  const project = getProject(projectId) ?? (await fetchProject(projectId));
  if (!project) notFound();
  if (project.status && project.status !== "READY") return <ProcessingView project={project} />;
  return <Studio project={project} clipId={typeof clip === "string" ? clip : undefined} />;
}
