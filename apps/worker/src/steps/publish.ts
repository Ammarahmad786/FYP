// Posts one finished export to one connected account.

import { UnrecoverableError } from "bullmq";
import { decryptToken, encryptToken, PROVIDERS, PublishError, REFRESH_BEFORE_MS, type Platform } from "@creatorsync/backend/social";
import { storage } from "@creatorsync/backend/storage";
import { prisma } from "@creatorsync/db";
import { stat } from "node:fs/promises";
import type { StepHandler } from "../lib/step";

export const publishPost: StepHandler = async ({ data, scratch, progress, log }) => {
  if (!data.postId) throw new UnrecoverableError("publish_post needs a postId");
  // Only a post that was never started goes out: a job run again after a crash must not post twice.
  const claimed = await prisma.scheduledPost.updateMany({ where: { id: data.postId, status: "SCHEDULED" }, data: { status: "PUBLISHING" } });
  if (!claimed.count) throw new UnrecoverableError("Publishing was interrupted. Check the account before posting this video again.");
  const post = await prisma.scheduledPost.findUniqueOrThrow({ where: { id: data.postId }, include: { socialAccount: true, export: { include: { outputMedia: true } } } });
  const account = post.socialAccount;
  const media = post.export.outputMedia;
  if (!media) throw new UnrecoverableError("The exported video has been deleted");
  const provider = PROVIDERS[account.platform as Platform];
  try {
    let accessToken = decryptToken(account.accessTokenEnc);
    if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() - Date.now() < REFRESH_BEFORE_MS[account.platform as Platform]) {
      const next = await provider.refresh({ accessToken, refreshToken: account.refreshTokenEnc ? decryptToken(account.refreshTokenEnc) : null });
      accessToken = next.accessToken;
      await prisma.socialAccount.update({ where: { id: account.id }, data: { accessTokenEnc: encryptToken(next.accessToken), refreshTokenEnc: next.refreshToken ? encryptToken(next.refreshToken) : null, tokenExpiresAt: next.expiresAt } });
    }
    progress(0.1);
    const file = await storage().toLocalFile(media.storageKey, scratch);
    const { size } = await stat(file);
    progress(0.2);
    const videoUrl = await storage().signGet(media.storageKey, { expiresSec: 2 * 3600 });
    const done = await provider.publish({ accessToken, externalId: account.externalAccountId, file, size, videoUrl, title: post.title ?? "Untitled", caption: post.caption, visibility: data.visibility ?? "private" });
    await prisma.scheduledPost.update({ where: { id: post.id }, data: { status: "PUBLISHED", externalPostId: done.id, externalUrl: done.url, publishedAt: new Date(), error: null } });
    log(`published to ${account.platform}`);
    return { url: done.url };
  } catch (e) {
    if (e instanceof PublishError) throw new UnrecoverableError(e.message);
    // Network trouble: the platform may or may not have the video, so the person decides what to do.
    log(`publishing to ${account.platform} failed: ${(e as Error).name}`);
    throw new UnrecoverableError("The connection was lost while publishing. Check the account before posting this video again.");
  }
};
