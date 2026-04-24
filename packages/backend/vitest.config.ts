import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    globals: false,
    testTimeout: 5_000,
    hookTimeout: 5_000,
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "error",
      PUBLIC_URL: "http://localhost:8467",
      DATABASE_PATH: ":memory:",
    },
  },
});
