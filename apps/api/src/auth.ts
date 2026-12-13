// Request identity. AUTH_MODE=clerk verifies the Clerk session JWT (Authorization: Bearer, or
// ?token= for EventSource, which cannot set headers) and provisions a user + personal workspace on
// first sight. AUTH_MODE=dev resolves every request to the seeded dev user and is refused in
// production by the config check.

import { createClerkClient, verifyToken } from "@clerk/backend";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ensurePersonalWorkspace } from "@creatorsync/backend/accounts";
import { env } from "@creatorsync/backend/config";
import { prisma, type WorkspaceRole } from "@creatorsync/db";

export interface Principal {
  userId: string;
  email: string;
  workspaceId: string;
  role: WorkspaceRole;
}

declare module "fastify" {
  interface FastifyRequest {
    principal: Principal;
  }
}

const DEV_AUTH_ID = "dev-user";
const RANK: Record<WorkspaceRole, number> = { VIEWER: 0, EDITOR: 1, ADMIN: 2 };

export function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  const q = (req.query as { token?: unknown } | undefined)?.token;
  return typeof q === "string" ? q : null;
}

/** Verifies a Clerk session token; returns the Clerk user id, or null for any invalid token. */
export async function verifyClerkToken(token: string): Promise<string | null> {
  const e = env();
  try {
    // Resolves to the claims and throws on any failure (expired, wrong signer, wrong origin).
    const claims = await verifyToken(token, {
      ...(e.CLERK_JWT_KEY ? { jwtKey: e.CLERK_JWT_KEY } : { secretKey: e.CLERK_SECRET_KEY }),
      authorizedParties: e.WEB_ORIGIN.split(","),
    });
    return (claims as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
}

let clerk: ReturnType<typeof createClerkClient> | null = null;

/** Local user row for a Clerk id; profile fields are fetched from Clerk only on first sign-in. */
async function upsertClerkUser(authId: string) {
  const existing = await prisma.user.findUnique({ where: { authId } });
  if (existing) return existing;
  clerk ??= createClerkClient({ secretKey: env().CLERK_SECRET_KEY });
  const profile = await clerk.users.getUser(authId);
  const email = profile.primaryEmailAddress?.emailAddress ?? profile.emailAddresses[0]?.emailAddress ?? `${authId}@users.clerk`;
  const name = [profile.firstName, profile.lastName].filter(Boolean).join(" ") || null;
  return prisma.user.upsert({
    where: { authId },
    create: { authId, email, name, avatarUrl: profile.imageUrl },
    update: {},
  });
}

async function resolveUser(req: FastifyRequest) {
  if (env().AUTH_MODE === "dev") return prisma.user.findUnique({ where: { authId: DEV_AUTH_ID } });
  const token = bearerToken(req);
  if (!token) return null;
  const authId = await verifyClerkToken(token);
  return authId ? upsertClerkUser(authId) : null;
}

export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const user = await resolveUser(req);
  if (!user) return reply.code(401).send({ error: "Unauthenticated" });
  await ensurePersonalWorkspace(prisma, user);

  const wanted = req.headers["x-workspace-id"];
  const membership = await prisma.workspaceMember.findFirst({
    where: { userId: user.id, ...(typeof wanted === "string" ? { workspaceId: wanted } : {}) },
    orderBy: { joinedAt: "asc" },
  });
  if (!membership) return reply.code(403).send({ error: "No access to this workspace" });
  req.principal = { userId: user.id, email: user.email, workspaceId: membership.workspaceId, role: membership.role };
}

export function requireRole(req: FastifyRequest, role: WorkspaceRole) {
  if (RANK[req.principal.role] < RANK[role]) {
    throw Object.assign(new Error(`Requires ${role} role`), { statusCode: 403 });
  }
}
