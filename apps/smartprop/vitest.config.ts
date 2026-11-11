import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig usa jsx "preserve" (Next lo compila); para las pruebas se transforma JSX aqui.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` lanza fuera del bundle de servidor de Next; en pruebas se usa un modulo vacio.
      "server-only": fileURLToPath(new URL("./src/test/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Las pruebas de componente piden jsdom con `// @vitest-environment jsdom`.
    setupFiles: ["./src/test/setup.ts"],
  },
});
