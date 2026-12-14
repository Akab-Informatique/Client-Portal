import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    // the old project-creation routes answer 410 in real life; the tests keep them open to exercise the billing of existing projects
    env: { ALLOW_PROJECT_CREATION: "1" },
  },
});
