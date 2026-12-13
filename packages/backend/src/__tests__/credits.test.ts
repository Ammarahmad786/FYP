import { describe, expect, it } from "vitest";
import { prisma } from "@creatorsync/db";
import { addMonth, ensurePersonalWorkspace, runBillingMaintenance } from "../accounts";
import { applyPlan, chargeForMedia, getUsage, InsufficientCreditsError, releaseForMedia, reserveForMedia, startPeriod } from "../credits";
import { dbAvailable, makeWorkspace } from "./db";

const online = await dbAvailable();

async function pro(workspaceId: string) {
  await applyPlan(prisma, workspaceId, "PRO");
  await startPeriod(prisma, { workspaceId, key: `${workspaceId}:p1`, includedSeconds: 3600 });
}

async function ledgerSum(workspaceId: string) {
  const r = await prisma.creditTransaction.aggregate({ where: { workspaceId }, _sum: { deltaSeconds: true } });
  return r._sum.deltaSeconds ?? 0;
}

describe.skipIf(!online)("credit ledger", () => {
  it("reserves, settles against the real duration and never charges a file twice", async () => {
    const { workspaceId } = await makeWorkspace();
    await pro(workspaceId);

    await reserveForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-m1`, seconds: 600 });
    await reserveForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-m1`, seconds: 600 }); // retry: no double hold
    let u = await getUsage(prisma, workspaceId);
    expect([u.balanceSeconds, u.reservedSeconds, u.availableSeconds]).toEqual([3600, 600, 3000]);

    // The real file is 612 s: the hold is released and the exact amount charged.
    expect(await chargeForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-m1`, seconds: 612 })).toEqual({ charged: 612, alreadyCharged: false });
    expect(await chargeForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-m1`, seconds: 612 })).toEqual({ charged: 0, alreadyCharged: true });
    u = await getUsage(prisma, workspaceId);
    expect([u.balanceSeconds, u.reservedSeconds, u.availableSeconds, u.usedSeconds]).toEqual([2988, 0, 2988, 612]);
    // The ledger's deltas always add up to the spendable balance.
    expect(await ledgerSum(workspaceId)).toBe(u.availableSeconds);
  });

  it("returns 402-style errors instead of overspending, even under concurrency", async () => {
    const { workspaceId } = await makeWorkspace();
    await pro(workspaceId);
    // Ten parallel 10-minute uploads against a 60-minute balance: exactly six fit.
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => reserveForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-c${i}`, seconds: 600 })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(6);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(InsufficientCreditsError);
    expect(rejected.reason.statusCode).toBe(402);
    expect((await getUsage(prisma, workspaceId)).availableSeconds).toBe(0);
  });

  it("releases holds for abandoned or failed uploads exactly once", async () => {
    const { workspaceId } = await makeWorkspace();
    await pro(workspaceId);
    await reserveForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-r1`, seconds: 300 });
    await releaseForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-r1`, note: "canceled" });
    await releaseForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-r1`, note: "canceled again" });
    const u = await getUsage(prisma, workspaceId);
    expect([u.reservedSeconds, u.availableSeconds]).toEqual([0, 3600]);
  });

  it("rejects a file longer than what's left when it is probed", async () => {
    const { workspaceId } = await makeWorkspace();
    await pro(workspaceId);
    await reserveForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-big`, seconds: 60 }); // client under-reported
    await expect(chargeForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-big`, seconds: 4000 })).rejects.toBeInstanceOf(InsufficientCreditsError);
    // The failed charge rolled back completely: the hold is still there for the failure handler.
    expect((await getUsage(prisma, workspaceId)).reservedSeconds).toBe(60);
  });

  it("expires leftovers and grants the allowance at each period, idempotently", async () => {
    const { workspaceId } = await makeWorkspace();
    await pro(workspaceId);
    await chargeForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-p`, seconds: 1000 });
    expect(await startPeriod(prisma, { workspaceId, key: `${workspaceId}:inv_2`, includedSeconds: 3600 })).toBe(true);
    expect(await startPeriod(prisma, { workspaceId, key: `${workspaceId}:inv_2`, includedSeconds: 3600 })).toBe(false);
    expect((await getUsage(prisma, workspaceId)).balanceSeconds).toBe(3600);
    const reasons = (await prisma.creditTransaction.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } })).map((t) => t.reason);
    expect(reasons).toEqual(["PERIOD_GRANT", "USAGE", "EXPIRY", "PERIOD_GRANT"]);
  });

  it("never limits unlimited plans but still records usage", async () => {
    const { workspaceId } = await makeWorkspace();
    await applyPlan(prisma, workspaceId, "ENTERPRISE");
    await reserveForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-e`, seconds: 99_999 });
    await chargeForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-e`, seconds: 99_999 });
    const u = await getUsage(prisma, workspaceId);
    expect(u.unlimited).toBe(true);
    expect(u.usedSeconds).toBe(99_999);
  });
});

describe.skipIf(!online)("account lifecycle", () => {
  it("onboards a new user onto Free with the welcome allowance, once", async () => {
    const user = await prisma.user.create({ data: { authId: `new-${Date.now()}`, email: `new${Date.now()}@test.local`, name: "Ada Lovelace" } });
    const ws = await ensurePersonalWorkspace(prisma, user);
    expect(await ensurePersonalWorkspace(prisma, user)).toBe(ws);
    const u = await getUsage(prisma, ws);
    expect([u.plan, u.availableSeconds, u.maxExportHeight, u.watermarkRequired]).toEqual(["FREE", 600, 720, true]);
  });

  it("renews Free periods and releases abandoned upload holds", async () => {
    const { user, workspaceId } = await makeWorkspace();
    const past = new Date(Date.now() - 40 * 24 * 3600_000);
    await applyPlan(prisma, workspaceId, "FREE", { currentPeriodStart: past, currentPeriodEnd: addMonth(past) });
    await startPeriod(prisma, { workspaceId, key: `${workspaceId}:old`, includedSeconds: 600 });
    await chargeForMedia(prisma, { workspaceId, mediaId: `${workspaceId}-used`, seconds: 500 });

    const media = await prisma.mediaFile.create({
      data: { workspaceId, uploadedById: user.id, kind: "SOURCE_VIDEO", status: "UPLOADING", bucket: "t", storageKey: `t/${workspaceId}/a.mp4`, createdAt: past },
    });
    await reserveForMedia(prisma, { workspaceId, mediaId: media.id, seconds: 60 });

    const result = await runBillingMaintenance(prisma);
    expect(result.renewed).toBeGreaterThanOrEqual(1);
    const u = await getUsage(prisma, workspaceId);
    expect([u.balanceSeconds, u.reservedSeconds]).toEqual([600, 0]);
    expect(new Date(u.periodEnd!).getTime()).toBeGreaterThan(Date.now());
    expect((await prisma.mediaFile.findUniqueOrThrow({ where: { id: media.id } })).status).toBe("FAILED");
  });
});
