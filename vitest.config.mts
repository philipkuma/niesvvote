import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: { alias: { "@": resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost/election_test?host=/tmp",
      OTP_SECRET: "test-secret-test-secret-test-secret-0123456789",
      STORAGE_DIR: "/tmp/election-test-storage",
      NODE_ENV: "test",
    },
  },
});
