import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // tsconfig usa `jsx: preserve` (lo compila Next); en pruebas oxc compila el JSX de los componentes.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": src("./src"),
      // `server-only` lanza fuera de un bundle de servidor de Next; en pruebas se reemplaza por un modulo vacio.
      "server-only": src("./src/test-utils/server-only-stub.ts"),
      // `next/font/local` es una macro del build de Next (D44: fuentes propias de las variantes); en pruebas se simula.
      "next/font/local": src("./src/test-utils/next-font-local-stub.ts"),
    },
  },
  test: { include: ["src/**/*.test.{ts,tsx}", "*.test.ts"], environment: "node" },
});
