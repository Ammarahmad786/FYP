// Accounts: email + password and Google sign-in, sessions, password reset. Better Auth does the
// security-sensitive work (scrypt hashes, signed httpOnly cookies, OAuth state/PKCE, one-time reset
// tokens); this file configures it for our tables and creates the administrator.
//
// The browser talks to /api/auth/* on the web app's own origin, which forwards here, so the session
// cookie belongs to the web app's host (see apps/web/src/app/api/auth).

import { APIError, betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { hashPassword } from "better-auth/crypto";
import { prisma, type PrismaClient } from "@creatorsync/db";
import { env } from "./config";
import { emailDelivery, sendMail } from "./mailer";

export const AUTH_BASE_PATH = "/api/auth";
/** Set by our own server code from the connection, never taken from the client. */
export const CLIENT_IP_HEADER = "x-creatorsync-client-ip";
export const MIN_PASSWORD_LENGTH = 8;

const DEV_AUTH_ID = "dev-user";

function createAuth() {
  const e = env();
  const webOrigins = e.WEB_ORIGIN.split(",");
  return betterAuth({
    appName: "CreatorSync",
    secret: e.AUTH_SECRET || e.SIGNING_SECRET,
    baseURL: webOrigins[0],
    basePath: AUTH_BASE_PATH,
    trustedOrigins: webOrigins,
    database: prismaAdapter(prisma, { provider: "postgresql", transaction: true }),
    telemetry: { enabled: false },
    user: {
      modelName: "user",
      fields: { image: "avatarUrl" },
    },
    session: {
      modelName: "authSession",
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    account: {
      modelName: "authAccount",
      encryptOAuthTokens: true,
      accountLinking: { enabled: true },
    },
    verification: { modelName: "authVerification" },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        await sendMail({
          to: user.email,
          subject: "Reset your CreatorSync password",
          text: `Hi ${user.name || "there"},\n\nOpen this link to choose a new password. It works once and expires in 1 hour:\n\n${url}\n\nIf you didn't ask for this, you can ignore this email.`,
        });
      },
    },
    // Only when mail can be delivered; an unverified address still works, but can't be linked to Google.
    emailVerification: {
      sendOnSignUp: emailDelivery() === "smtp",
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendMail({ to: user.email, subject: "Confirm your CreatorSync email", text: `Hi ${user.name || "there"},\n\nOpen this link to confirm your email address:\n\n${url}` });
      },
    },
    socialProviders: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? { google: { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET, prompt: "select_account" } } : {},
    rateLimit: {
      enabled: e.NODE_ENV !== "test",
      window: 60,
      max: 120,
      customRules: {
        "/get-session": false,
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 300, max: 5 },
      },
    },
    advanced: {
      cookiePrefix: "creatorsync",
      useSecureCookies: webOrigins[0].startsWith("https://"),
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      ...(e.COOKIE_DOMAIN ? { crossSubDomainCookies: { enabled: true, domain: e.COOKIE_DOMAIN } } : {}),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { suspendedAt: true } });
            if (user?.suspendedAt) throw new APIError("FORBIDDEN", { message: "This account is suspended. Contact support." });
          },
        },
      },
    },
  });
}

type Auth = ReturnType<typeof createAuth>;
let cached: Auth | null = null;

export function auth(): Auth {
  cached ??= createAuth();
  return cached;
}

export const googleEnabled = () => !!(env().GOOGLE_CLIENT_ID && env().GOOGLE_CLIENT_SECRET);

/** Stores a new password hash for the user's email sign-in, creating it if they only had Google. */
async function setPassword(db: PrismaClient, userId: string, password: string) {
  const hash = await hashPassword(password);
  await db.authAccount.upsert({
    where: { providerId_accountId: { providerId: "credential", accountId: userId } },
    create: { providerId: "credential", accountId: userId, userId, password: hash },
    update: { password: hash },
  });
}

/**
 * Creates the administrator from ADMIN_EMAIL + ADMIN_PASSWORD. Runs at every API start and is a no-op
 * once the account exists, so a password changed in the app is never overwritten by the environment
 * (use `npm run admin:reset` for that).
 */
export async function ensureAdmin(db: PrismaClient, opts: { email: string; password: string; resetPassword?: boolean }): Promise<"created" | "unchanged" | "reset" | "skipped"> {
  const email = opts.email.trim().toLowerCase();
  if (!email || !opts.password) return "skipped";
  if (opts.password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters");

  const existing = await db.user.findUnique({ where: { email }, include: { accounts: { where: { providerId: "credential" } } } });
  if (existing?.role === "ADMIN" && existing.accounts.length && !opts.resetPassword) return "unchanged";

  const flags = { role: "ADMIN" as const, emailVerified: true, suspendedAt: null, onboardedAt: existing?.onboardedAt ?? new Date() };
  let userId = existing?.id;
  if (existing) {
    // Someone may have registered this address before the admin existed: their way in ends here.
    if (existing.role !== "ADMIN") await db.authAccount.deleteMany({ where: { userId: existing.id } });
    await db.authSession.deleteMany({ where: { userId: existing.id } });
    await db.user.update({ where: { id: existing.id }, data: flags });
  } else {
    // On a machine that has been used with AUTH_MODE=dev, the admin takes over the dev user, so the
    // projects made before accounts existed stay reachable.
    const dev = await db.user.findUnique({ where: { authId: DEV_AUTH_ID } });
    const adopt = dev && dev.role !== "ADMIN" ? dev : null;
    const user = adopt
      ? await db.user.update({ where: { id: adopt.id }, data: { ...flags, email, name: "Admin" } })
      : await db.user.create({ data: { ...flags, email, name: "Admin" } });
    userId = user.id;
  }
  await setPassword(db, userId!, opts.password);
  return existing?.role === "ADMIN" ? "reset" : "created";
}
