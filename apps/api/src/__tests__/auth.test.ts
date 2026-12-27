// The account journey through the real HTTP app and a real database: sign-up, sessions, reset, roles,
// plan rules, and one person's projects staying invisible to another.

import type { FastifyInstance, InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const WEB = "https://app.creatorsync.test";
Object.assign(process.env, {
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused",
  SIGNING_SECRET: "test-secret-0123456789-0123456789-ab",
  AUTH_SECRET: "",
  AUTH_MODE: "accounts",
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  WEB_ORIGIN: WEB,
  COOKIE_DOMAIN: "",
  SMTP_URL: "",
  STRIPE_SECRET_KEY: "",
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
});

const { prisma } = await import("@creatorsync/db");
const online = await prisma.$queryRaw`SELECT 1`.then(() => true, () => false);

const run = Math.random().toString(36).slice(2, 8);
const PASSWORD = `pw-${run}-${run}`;
let app: FastifyInstance;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(method: InjectOptions["method"], url: string, opts: { cookie?: string; body?: unknown; origin?: string } = {}) {
  const res = await app.inject({
    method,
    url,
    headers: { origin: opts.origin ?? WEB, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
    payload: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const set = [res.headers["set-cookie"] ?? []].flat();
  let json: Json = {};
  try {
    json = res.json();
  } catch {}
  return { status: res.statusCode, json, set, cookie: set.map((c) => c.split(";")[0]).join("; ") };
}

async function signUp(name: string) {
  const email = `${name}-${run}@test.local`;
  const res = await call("POST", "/api/auth/sign-up/email", { body: { name, email, password: PASSWORD } });
  expect(res.status).toBe(200);
  return { email, cookie: res.cookie, set: res.set };
}

describe.skipIf(!online)("accounts", () => {
  beforeAll(async () => {
    const { buildApp } = await import("../app");
    app = await buildApp();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it("signs up with a hashed password and a protected session cookie", async () => {
    const { email, cookie, set } = await signUp("ada");
    const session = set.find((c) => c.includes("session_token"))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=Lax/i);

    const account = await prisma.authAccount.findFirstOrThrow({ where: { user: { email } } });
    expect(account.password).toBeTruthy();
    expect(account.password).not.toContain(PASSWORD);

    const me = await call("GET", "/v1/me", { cookie });
    expect(me.json).toMatchObject({ user: { email, isAdmin: false, onboarded: false, hasPassword: true }, usage: { plan: "FREE", unlimited: false, watermarkRequired: true } });
    await call("POST", "/v1/me/onboarding", { cookie, body: {} });
    expect((await call("GET", "/v1/me", { cookie })).json.user.onboarded).toBe(true);
  });

  it("refuses strangers, wrong passwords, forged cookies and other sites", async () => {
    const { email, cookie } = await signUp("bob");
    expect((await call("GET", "/v1/me")).status).toBe(401);
    expect((await call("GET", "/v1/me", { cookie: cookie.replace(/=.{8}/, "=AAAAAAAA") })).status).toBe(401);
    expect((await call("POST", "/api/auth/sign-in/email", { body: { email, password: "not-the-password" } })).status).toBe(401);
    expect((await call("PATCH", "/v1/me", { cookie, body: { name: "x" }, origin: "https://evil.example" })).status).toBe(403);
    // A role can't be claimed at sign-up.
    const sneaky = await call("POST", "/api/auth/sign-up/email", { body: { name: "eve", email: `eve-${run}@test.local`, password: PASSWORD, role: "ADMIN" } });
    if (sneaky.status === 200) expect((await call("GET", "/v1/me", { cookie: sneaky.cookie })).json.user.isAdmin).toBe(false);
  });

  it("signs out, and signs back in", async () => {
    const { email, cookie } = await signUp("cy");
    expect((await call("POST", "/api/auth/sign-out", { cookie, body: {} })).status).toBe(200);
    expect((await call("GET", "/v1/me", { cookie })).status).toBe(401);
    const back = await call("POST", "/api/auth/sign-in/email", { body: { email, password: PASSWORD } });
    expect((await call("GET", "/v1/me", { cookie: back.cookie })).json.user.email).toBe(email);
  });

  it("resets a password once, and ends every old session", async () => {
    const { email, cookie } = await signUp("di");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await call("POST", "/api/auth/request-password-reset", { body: { email, redirectTo: `${WEB}/reset-password` } })).status).toBe(200);
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    const token = /reset-password\/([^?\s]+)/.exec(log.mock.calls.flat().join("\n"))![1];
    // Asking about an unknown address looks the same from outside.
    expect((await call("POST", "/api/auth/request-password-reset", { body: { email: `nobody-${run}@test.local`, redirectTo: `${WEB}/reset-password` } })).status).toBe(200);
    log.mockRestore();

    const newPassword = `${PASSWORD}-new`;
    expect((await call("POST", "/api/auth/reset-password", { body: { token, newPassword } })).status).toBe(200);
    expect((await call("POST", "/api/auth/reset-password", { body: { token, newPassword } })).status).toBe(400);
    expect((await call("GET", "/v1/me", { cookie })).status).toBe(401);
    expect((await call("POST", "/api/auth/sign-in/email", { body: { email, password: PASSWORD } })).status).toBe(401);
    expect((await call("POST", "/api/auth/sign-in/email", { body: { email, password: newPassword } })).status).toBe(200);
  });

  it("gives the administrator everything without a subscription, and nobody else the admin area", async () => {
    const { ensureAdmin } = await import("@creatorsync/backend/auth");
    const email = `boss-${run}@test.local`;
    // Someone squatting on the address loses it.
    const squatter = await call("POST", "/api/auth/sign-up/email", { body: { name: "squatter", email, password: PASSWORD } });
    const adminPassword = `admin-${PASSWORD}`;
    expect(await ensureAdmin(prisma, { email, password: adminPassword })).toBe("created");
    expect(await ensureAdmin(prisma, { email, password: "something-else-entirely" })).toBe("unchanged");
    expect((await call("GET", "/v1/me", { cookie: squatter.cookie })).status).toBe(401);
    expect((await call("POST", "/api/auth/sign-in/email", { body: { email, password: PASSWORD } })).status).toBe(401);

    const { cookie } = await call("POST", "/api/auth/sign-in/email", { body: { email, password: adminPassword } });
    const me = await call("GET", "/v1/me", { cookie });
    expect(me.json).toMatchObject({ user: { isAdmin: true, onboarded: true }, usage: { admin: true, unlimited: true, watermarkRequired: false, maxExportHeight: 2160, periodEnd: null } });
    expect((await call("POST", "/v1/billing/checkout", { cookie, body: { tier: "PRO" } })).status).toBe(409);

    const user = await signUp("flo");
    expect((await call("GET", "/v1/admin/users", { cookie: user.cookie })).status).toBe(404);
    const found = await call("GET", `/v1/admin/users?q=${user.email}`, { cookie });
    expect(found.json.users).toHaveLength(1);
    const id = found.json.users[0].id;

    // Plans can be granted by hand; suspension signs the person out at once.
    await call("GET", "/v1/me", { cookie: user.cookie });
    expect((await call("PATCH", `/v1/admin/users/${id}`, { cookie, body: { plan: "PRO" } })).status).toBe(200);
    expect((await call("GET", "/v1/me", { cookie: user.cookie })).json.usage).toMatchObject({ plan: "PRO", watermarkRequired: false });
    await call("PATCH", `/v1/admin/users/${id}`, { cookie, body: { suspended: true } });
    expect((await call("GET", "/v1/me", { cookie: user.cookie })).status).toBe(401);
    expect((await call("POST", "/api/auth/sign-in/email", { body: { email: user.email, password: PASSWORD } })).status).toBe(403);
    expect((await call("PATCH", `/v1/admin/users/${me.json.user.id}`, { cookie, body: { suspended: true } })).status).toBe(409);
  });

  it("keeps projects private and saves the timeline without losing newer edits", async () => {
    const owner = await signUp("gil");
    const other = await signUp("hal");
    const me = (await call("GET", "/v1/me", { cookie: owner.cookie })).json;
    await call("GET", "/v1/me", { cookie: other.cookie });
    const project = await prisma.project.create({ data: { workspaceId: me.workspace.id, createdById: me.user.id, name: "Mine", status: "READY" } });
    const url = `/v1/projects/${project.id}`;
    const { initialDoc } = await import("@creatorsync/core/templates");
    const doc = initialDoc(5000, "square");

    for (const [method, path, body] of [["GET", url], ["PATCH", url, { name: "Stolen" }], ["DELETE", url], ["PUT", `${url}/editor`, { doc, revision: 0 }]] as const) {
      expect((await call(method, path, { cookie: other.cookie, body })).status).toBe(404);
    }
    expect((await call("PUT", `${url}/editor`, { cookie: owner.cookie, body: { doc, revision: 0 } })).json).toEqual({ revision: 1 });
    expect((await call("PUT", `${url}/editor`, { cookie: owner.cookie, body: { doc, revision: 0 } })).status).toBe(409);
    expect((await call("PUT", `${url}/editor`, { cookie: owner.cookie, body: { doc: { ...doc, segments: [{ id: "a", startMs: 5, endMs: 1 }] }, revision: 1 } })).status).toBe(400);
    const saved = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(saved.editorState).toEqual(doc);
    expect((await call("DELETE", url, { cookie: owner.cookie })).status).toBe(204);
    expect((await call("GET", url, { cookie: owner.cookie })).status).toBe(404);
  });
});
