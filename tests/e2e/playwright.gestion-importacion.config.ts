import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Solo la importacion desde planilla y las alertas de propietarios sin liquidar y de cobertura (E2E-14g, GM6-10): los fakes (Resend y su
 * reenvio a Mailpit), la API comun (alta de datos y backoffice), la API con features (la que usa el panel) y el panel. No levanta los
 * sitios ni el build de Omega: arranca en segundos. Se corre con
 * `pnpm test:e2e --config playwright.gestion-importacion.config.ts` (usa el mismo mundo sembrado que el E2E completo).
 */
const NEEDED = new Set(["fakes", "api", "api-features", "smartprop"]);

export default defineConfig({
  ...base,
  projects: [
    {
      name: "gestion-importacion",
      use: base.projects?.[0]?.use ?? {},
      testMatch: /e2e-14-gestion-importacion-alertas\.spec\.ts$/,
    },
  ],
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
