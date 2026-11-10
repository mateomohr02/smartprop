import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": src("./src"),
      // `server-only` lanza fuera de un bundle de servidor de Next; en pruebas se reemplaza por un modulo vacio.
      "server-only": src("./src/test-utils/server-only-stub.ts"),
    },
  },
  test: { include: ["src/**/*.test.ts", "*.test.ts"], environment: "node" },
});
