import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Solo el recorrido completo de la gestion (E2E-14h, GM6-10): resumen G1, configuracion G15, la tarjeta B4 del backoffice, el menu
 * «Gestion» y la accesibilidad de G1 a G15. Levanta los fakes (Resend y su reenvio a Mailpit), la API comun (alta de datos y
 * backoffice), la API con features (la que usa el panel) y el panel; no levanta los sitios ni el build de Omega. Se corre con
 * `pnpm test:e2e --config playwright.gestion-recorrido.config.ts` (usa el mismo mundo sembrado que el E2E completo).
 */
const NEEDED = new Set(["fakes", "api", "api-features", "smartprop"]);

export default defineConfig({
  ...base,
  projects: [
    {
      name: "gestion-recorrido",
      use: base.projects?.[0]?.use ?? {},
      testMatch: /e2e-14-gestion-recorrido\.spec\.ts$/,
    },
  ],
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
