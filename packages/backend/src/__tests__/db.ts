import { prisma } from "@creatorsync/db";

export async function dbAvailable(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

let n = 0;
/** A fresh user + workspace per test, so tests never share ledger state. */
export async function makeWorkspace() {
  const id = `${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const user = await prisma.user.create({ data: { authId: `test-${id}`, email: `${id}@test.local` } });
  const ws = await prisma.workspace.create({ data: { name: "Test", slug: `t-${id}`, ownerId: user.id, members: { create: { userId: user.id, role: "ADMIN" } } } });
  return { user, workspaceId: ws.id };
}
