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
      <StudioLoader params={props.params} />
    </Suspense>
  );
}

async function StudioLoader({ params }: Pick<Props, "params">) {
  const { projectId } = await params;
  const project = getProject(projectId) ?? (await fetchProject(projectId));
  if (!project) notFound();
  if (project.status && project.status !== "READY") return <ProcessingView project={project} />;
  return <Studio project={project} />;
}
