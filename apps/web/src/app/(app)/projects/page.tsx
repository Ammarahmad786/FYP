import type { Metadata } from "next";
import { LiveProjects } from "@/components/projects/live-projects";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";
import { ProjectCard } from "@/components/projects/project-card";
import { listProjects } from "@/lib/mock/projects";

export const metadata: Metadata = { title: "Projects" };

export default function ProjectsPage() {
  const projects = listProjects();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a long video and CreatorSync transcribes it, finds the best clips and captions them.
          </p>
        </div>
        <NewProjectDialog />
      </header>
      <LiveProjects />
      <h2 className="mt-10 text-sm font-medium text-muted-foreground">Sample projects</h2>
      <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {projects.map((p) => (
          <ProjectCard key={p.id} project={p} />
        ))}
      </div>
    </div>
  );
}
