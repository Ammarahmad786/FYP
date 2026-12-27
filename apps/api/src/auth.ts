// Request identity. AUTH_MODE=accounts reads the Better Auth session cookie; AUTH_MODE=dev resolves
// every request to the seeded dev user and is refused in production by the config check.

import { fromNodeHeaders } from "better-auth/node";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ensurePersonalWorkspace } from "@creatorsync/backend/accounts";
import { auth } from "@creatorsync/backend/auth";
import { env } from "@creatorsync/backend/config";
import { prisma, type UserRole, type WorkspaceRole } from "@creatorsync/db";

export interface Principal {
  userId: string;
  email: string;
  workspaceId: string;
  role: WorkspaceRole;
  /** Platform administrator: no plan limits, and access to /v1/admin. */
  isAdmin: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    principal: Principal;
  }
}

const DEV_AUTH_ID = "dev-user";
const RANK: Record<WorkspaceRole, number> = { VIEWER: 0, EDITOR: 1, ADMIN: 2 };
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

interface CurrentUser {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  suspendedAt: Date | null;
}

async function resolveUser(req: FastifyRequest): Promise<CurrentUser | null> {
  if (env().AUTH_MODE === "dev") return prisma.user.findUnique({ where: { authId: DEV_AUTH_ID } });
  const session = await auth().api.getSession({ headers: fromNodeHeaders(req.headers) });
  // Role and suspension are read fresh, so a change by an administrator applies to the next request.
  return session ? prisma.user.findUnique({ where: { id: session.user.id } }) : null;
}

/** Cookies are sent by any page on a sibling site, so writes must come from our own web app. */
export function foreignOrigin(req: Pick<FastifyRequest, "method" | "headers">): boolean {
  if (SAFE_METHODS.has(req.method)) return false;
  const origin = req.headers.origin;
  return !!origin && !env().WEB_ORIGIN.split(",").includes(origin);
}

export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  if (foreignOrigin(req)) return reply.code(403).send({ error: "Request from an unknown site" });
  const user = await resolveUser(req);
  if (!user) return reply.code(401).send({ error: "Please sign in" });
  if (user.suspendedAt) return reply.code(403).send({ error: "This account is suspended. Contact support." });
  await ensurePersonalWorkspace(prisma, user);

  const wanted = req.headers["x-workspace-id"];
  const membership = await prisma.workspaceMember.findFirst({
    where: { userId: user.id, ...(typeof wanted === "string" ? { workspaceId: wanted } : {}) },
    orderBy: { joinedAt: "asc" },
  });
  if (!membership) return reply.code(403).send({ error: "No access to this workspace" });
  req.principal = { userId: user.id, email: user.email, workspaceId: membership.workspaceId, role: membership.role, isAdmin: user.role === "ADMIN" };
}

export function requireRole(req: FastifyRequest, role: WorkspaceRole) {
  if (RANK[req.principal.role] < RANK[role]) {
    throw Object.assign(new Error(`Requires ${role} role`), { statusCode: 403 });
  }
}

/** Platform administrators only. Hidden from everyone else rather than announced. */
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!req.principal?.isAdmin) return reply.code(404).send({ error: "Not found" });
}
