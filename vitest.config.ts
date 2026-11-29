import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  resolve: {
    alias: [{ find: /^@\//, replacement: fileURLToPath(new URL("./src/", import.meta.url)) }],
  },
  test: {
    include: ["src/**/*.test.ts"],
    // `pnpm test:sandbox` runs in "sandbox" mode; only then does the real M-Pesa sandbox suite run.
    env: mode === "sandbox" ? { PAGAMOZ_SANDBOX: "1" } : {},
  },
}));
