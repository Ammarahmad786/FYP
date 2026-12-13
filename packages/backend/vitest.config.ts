import { defineConfig } from "vitest/config";

// Integration tests run against a separate database (see docs/phase-4-deployment.md). They skip
// themselves when it isn't reachable.
export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://creatorsync:creatorsync@localhost:5432/creatorsync_test",
      SIGNING_SECRET: "test-secret-0123456789",
    },
    fileParallelism: false,
  },
});
