import type { Metadata } from "next";
import { LiveProjects } from "@/components/projects/live-projects";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";

export const metadata: Metadata = { title: "My projects" };

export default function ProjectsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">My projects</h1>
          <p className="mt-1 text-sm text-muted-foreground">Only you can see these.</p>
        </div>
        <NewProjectDialog />
      </header>
      <LiveProjects />
    </div>
  );
}
