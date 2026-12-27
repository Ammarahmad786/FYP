import { env } from "@creatorsync/backend/config";
import { ensureAdmin } from "@creatorsync/backend/auth";
import { prisma } from "@creatorsync/db";
import { buildApp } from "./app";

const app = await buildApp();
const e = env();
const admin = await ensureAdmin(prisma, { email: e.ADMIN_EMAIL, password: e.ADMIN_PASSWORD });
if (admin !== "unchanged") app.log.info(admin === "skipped" ? "no administrator configured (ADMIN_EMAIL, ADMIN_PASSWORD)" : `administrator ${admin}`);
await app.listen({ port: e.API_PORT, host: "0.0.0.0" });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
