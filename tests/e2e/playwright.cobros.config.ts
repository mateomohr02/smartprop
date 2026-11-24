import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Solo los cobros D43 (E2E-13): los fakes (con el simulador de Mercado Pago), la API comun (inicio de sesion), `apiBilling` y la
 * instancia del panel que habla con ella. No levanta los sitios ni el build de Omega: arranca en segundos. Se corre con
 * `pnpm test:e2e --config playwright.cobros.config.ts` (usa el mismo mundo sembrado que el E2E completo).
 */
const NEEDED = new Set(["fakes", "api", "api-billing", "smartprop-billing"]);

export default defineConfig({
  ...base,
  projects: [
    {
      name: "cobros",
      use: base.projects?.[0]?.use ?? {},
      testMatch: /e2e-13-cobros[^/\\]*\.spec\.ts$/,
    },
  ],
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
