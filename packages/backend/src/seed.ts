// Seed, safe to run on every deploy: the administrator, the system caption presets and, with
// AUTH_MODE=dev, the shared dev user on the Pro plan.

import { CAPTION_PRESETS } from "@creatorsync/core/captions/presets";
import { PLANS } from "@creatorsync/core/plans";
import { prisma } from "@creatorsync/db";
import { addMonth } from "./accounts";
import { ensureAdmin } from "./auth";
import { env } from "./config";
import { applyPlan, startPeriod } from "./credits";

async function seedDevUser() {
  const user = await prisma.user.upsert({
    where: { authId: "dev-user" },
    update: {},
    create: { authId: "dev-user", onboardedAt: new Date(), email: "dev@creatorsync.local", name: "Dev Creator" },
  });
  const workspace = await prisma.workspace.upsert({
    where: { slug: "dev" },
    update: {},
    create: { name: "Dev Studio", slug: "dev", ownerId: user.id, members: { create: { userId: user.id, role: "ADMIN" } } },
  });

  const existing = await prisma.subscription.findUnique({ where: { workspaceId: workspace.id } });
  if (!existing) {
    const now = new Date();
    await applyPlan(prisma, workspace.id, "PRO", { billingProvider: "none", currentPeriodStart: now, currentPeriodEnd: addMonth(now) });
    await startPeriod(prisma, { workspaceId: workspace.id, key: `${workspace.id}:${now.toISOString()}`, includedSeconds: PLANS.PRO.includedSeconds, note: "dev seed" });
  }
  console.log(`Seeded ${user.email} in "${workspace.name}" (${workspace.id})`);
}

async function main() {
  const e = env();
  // The shared dev user has no password, so it only exists where AUTH_MODE=dev can use it.
  if (e.AUTH_MODE === "dev") await seedDevUser();
  const admin = await ensureAdmin(prisma, { email: e.ADMIN_EMAIL, password: e.ADMIN_PASSWORD, resetPassword: process.argv.includes("--reset-admin-password") });
  console.log(admin === "skipped" ? "No administrator: set ADMIN_EMAIL and ADMIN_PASSWORD to create one" : `Administrator ${admin}`);

  for (const style of Object.values(CAPTION_PRESETS)) {
    const { name, preset, ...fields } = style;
    const found = await prisma.subtitleStyle.findFirst({ where: { isSystem: true, preset } });
    const data = { name, preset, isSystem: true, ...fields };
    if (found) await prisma.subtitleStyle.update({ where: { id: found.id }, data });
    else await prisma.subtitleStyle.create({ data });
  }
  console.log("Caption presets are up to date");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
