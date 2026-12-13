// Development seed: the dev user (AUTH_MODE=dev), a workspace on Pro with its monthly allowance
// granted through the ledger, and the system caption presets.

import { CAPTION_PRESETS } from "@creatorsync/core/captions/presets";
import { PLANS } from "@creatorsync/core/plans";
import { prisma } from "@creatorsync/db";
import { addMonth } from "./accounts";
import { applyPlan, startPeriod } from "./credits";

async function main() {
  const user = await prisma.user.upsert({
    where: { authId: "dev-user" },
    update: {},
    create: { authId: "dev-user", email: "dev@creatorsync.local", name: "Dev Creator" },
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

  for (const style of Object.values(CAPTION_PRESETS)) {
    const { name, preset, ...fields } = style;
    const found = await prisma.subtitleStyle.findFirst({ where: { isSystem: true, preset } });
    const data = { name, preset, isSystem: true, ...fields };
    if (found) await prisma.subtitleStyle.update({ where: { id: found.id }, data });
    else await prisma.subtitleStyle.create({ data });
  }
  console.log(`Seeded ${user.email} in "${workspace.name}" (${workspace.id}) on the Pro plan`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
