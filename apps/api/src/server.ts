import { env } from "@creatorsync/backend/config";
import { buildApp } from "./app";

const app = await buildApp();
await app.listen({ port: env().API_PORT, host: "0.0.0.0" });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
