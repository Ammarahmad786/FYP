import { notFound, redirect } from "next/navigation";
import type { ProjectData } from "@creatorsync/core/types";
import { ApiError, fetchProject } from "./api";

/** A project for a server component: 404 when it isn't theirs, sign-in when the session has ended. */
export async function loadProject(id: string, path: string): Promise<ProjectData> {
  let project: ProjectData | null;
  try {
    project = await fetchProject(id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
    throw e;
  }
  if (!project) notFound();
  return project;
}
