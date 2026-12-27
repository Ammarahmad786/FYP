import type { Metadata } from "next";
import { LiveProjects } from "@/components/projects/live-projects";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";

export const metadata: Metadata = { title: "Clipper" };

export default function ClipperPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Clipper</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Turn a long video into short clips. Choose a video to see its best moments, trim them, pick an opening line and download them.
          </p>
        </div>
        <NewProjectDialog base="/clipper" label="Clip a new video" />
      </header>
      <LiveProjects base="/clipper" />
    </div>
  );
}
