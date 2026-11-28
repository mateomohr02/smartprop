import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Solo la anulacion de cuotas (E2E-14e): los fakes, la API comun (alta de datos), la API con features (la que usa el panel y la que
 * vuelca a disco los PDF de los recibos) y el panel. No levanta los sitios ni el build de Omega: arranca en segundos. Se corre con
 * `pnpm test:e2e --config playwright.gestion-anular.config.ts` (usa el mismo mundo sembrado que el E2E completo).
 */
const NEEDED = new Set(["fakes", "api", "api-features", "smartprop"]);

export default defineConfig({
  ...base,
  projects: [
    {
      name: "gestion-anular",
      use: base.projects?.[0]?.use ?? {},
      testMatch: /e2e-14-gestion-anular-cuota.spec.ts$/,
    },
  ],
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
