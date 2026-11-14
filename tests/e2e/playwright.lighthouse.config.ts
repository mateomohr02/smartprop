import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Medicion de calidad web (NF-02, NF-03): Lighthouse sobre el sitio REAL de Omega (build de PRODUCCION, API real, Postgres
 * con RLS), en mobile. Se mide el sitio de produccion porque el SEO de uno que no lo es (noindex, robots que bloquea todo)
 * da puntajes que no son los de un sitio real. Es lento (varias corridas por pagina) y por eso NO forma parte de `pnpm test:e2e`: se corre aparte con
 * `pnpm test:lighthouse` (usa el mismo mundo sembrado que el E2E: `tests/e2e/run-e2e.ts`).
 * Levanta solo lo necesario: los fakes, las dos APIs y el sitio de Omega.
 */
const NEEDED = new Set(["fakes", "api", "api-features", "site-f"]);

export default defineConfig({
  ...base,
  testDir: "./lighthouse",
  projects: [{ name: "lighthouse" }],
  fullyParallel: false,
  workers: 1,
  timeout: 600_000,
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
