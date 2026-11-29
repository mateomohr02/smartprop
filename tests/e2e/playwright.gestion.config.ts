import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Solo la cadena de gestion (E2E-14 a..f: libro, contratos, cuotas, cobros, anular cuota, liquidaciones importacion con sus alertas y recorrido), EN SU ORDEN y uno detras de
 * otro, con lo que cada uno deja en A y C para el siguiente (el estado que el E2E completo les da). Levanta lo que usan: los fakes, la API
 * comun, la API con features y el panel; no los sitios ni el build de Omega. Se corre con
 * `pnpm test:e2e --config playwright.gestion.config.ts` (mismo mundo sembrado que el E2E completo).
 */
const NEEDED = new Set(["fakes", "api", "api-features", "smartprop"]);
const CHAIN = new Set([
  "gestion",
  "gestion-contratos",
  "gestion-cuotas",
  "gestion-cobros",
  "gestion-anular",
  "gestion-liquidaciones",
  "gestion-importacion",
  "gestion-recorrido",
]);

export default defineConfig({
  ...base,
  projects: (base.projects ?? [])
    .filter((project) => CHAIN.has(project.name ?? ""))
    .map((project) =>
      // El primero de la cadena dependia de `cobros` (E2E-13), que aca no corre.
      project.name === "gestion" ? { ...project, dependencies: [] } : project,
    ),
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).filter((server) =>
    NEEDED.has((server as { name?: string }).name ?? ""),
  ),
});
