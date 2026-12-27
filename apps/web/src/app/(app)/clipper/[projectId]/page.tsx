import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ClipperView } from "@/components/clipper/clipper-view";
import { ProcessingView } from "@/components/studio/processing-view";
import { fetchProject } from "@/lib/api";

type Props = PageProps<"/clipper/[projectId]">;

export const metadata: Metadata = { title: "Clipper" };

export default function ClipperProjectPage(props: Props) {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-[50vh] place-items-center">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <ClipperLoader params={props.params} />
    </Suspense>
  );
}

async function ClipperLoader({ params }: Pick<Props, "params">) {
  const { projectId } = await params;
  const project = await fetchProject(projectId);
  if (!project) notFound();
  if (project.status !== "READY") return <ProcessingView project={project} />;
  return <ClipperView project={project} />;
}
