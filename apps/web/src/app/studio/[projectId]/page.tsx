import { Suspense } from "react";
import type { Metadata } from "next";
import { Studio } from "@/components/studio/studio";
import { ProcessingView } from "@/components/studio/processing-view";
import { StudioSkeleton } from "@/components/studio/studio-skeleton";
import { loadProject } from "@/lib/load-project";

type Props = PageProps<"/studio/[projectId]">;

export const metadata: Metadata = { title: "Studio" };

// The editor chrome prerenders as a static shell; the project (per-user data from the API) streams
// in behind the Suspense boundary.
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
  const project = await loadProject(projectId, `/studio/${projectId}`);
  if (project.status !== "READY") return <ProcessingView project={project} />;
  return <Studio project={project} clipId={typeof clip === "string" ? clip : undefined} />;
}
