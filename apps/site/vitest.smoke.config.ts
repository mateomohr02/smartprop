import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Prueba de humo contra el sitio compilado (`next build` primero): `pnpm --filter @smartprop/site test:smoke`. */
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: { "@": src("./src"), "server-only": src("./src/test-utils/server-only-stub.ts") },
  },
  test: {
    include: ["smoke/**/*.smoke.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
