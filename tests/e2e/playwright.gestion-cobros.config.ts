import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Solo la gestion de cobros (E2E-14d): los fakes, la API comun (alta de datos), la API con features (la que usa el panel y la que
 * vuelca a disco los PDF de los recibos) y el panel. No levanta los sitios ni el build de Omega: arranca en segundos. Se corre con
 * `pnpm test:e2e --config playwright.gestion-cobros.config.ts` (usa el mismo mundo sembrado que el E2E completo).
 */
const NEEDED = new Set(["fakes", "api", "api-features", "smartprop"]);

export default defineConfig({
  ...base,
  projects: [
    {
      name: "gestion-cobros",
      use: base.projects?.[0]?.use ?? {},
      testMatch: /e2e-14-gestion-cobros\.spec\.ts$/,
    },
  ],
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
