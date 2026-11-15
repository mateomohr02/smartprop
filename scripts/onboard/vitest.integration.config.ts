import { defineConfig } from "vitest/config";

/**
 * Integracion del script `onboard`: Postgres real (Testcontainers, con las mismas migraciones de la API) y el
 * servidor de fakes de `infra/fakes`. Docker apagado aborta la corrida; 0 pruebas o pruebas saltadas la hacen
 * fallar (reporter estricto).
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.int.test.ts"],
    hookTimeout: 240_000,
    testTimeout: 120_000,
    pool: "forks",
    globalSetup: ["./test/require-docker.ts"],
    reporters: ["default", "./test/strict-reporter.ts"],
  },
});
