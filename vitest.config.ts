import { defineConfig } from "vitest/config";

// Browser tests (tests/browser) need Chrome or Playwright's Chromium and run
// separately with `npm run test:browser`.
export default defineConfig({
  test: {
    include: ["tests/*.test.ts"],
  },
});
