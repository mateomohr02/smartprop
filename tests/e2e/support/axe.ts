import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";

/**
 * axe-core en el navegador real (con contraste de color, que jsdom no puede medir). La libreria es
 * dependencia de `apps/smartprop`: se lee de ahi, sin agregar otra copia al lockfile.
 */
const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(
  join(
    dirname(require.resolve("@smartprop/smartprop/package.json")),
    "node_modules",
    "axe-core",
    "axe.min.js",
  ),
  "utf8",
);

interface AxeResults {
  violations: { id: string; impact: string | null; help: string; nodes: { target: unknown[] }[] }[];
}

/** Violaciones graves (serious/critical) de la pagina actual, como `regla: ayuda [selectores]`. */
export async function seriousViolations(page: Page): Promise<string[]> {
  await page.evaluate(`${AXE_SOURCE}\n;undefined`);
  const results = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document) => Promise<AxeResults> } }).axe;
    return axe.run(document);
  });
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} [${v.nodes.map((n) => String(n.target[0])).join(" | ")}]`);
}

/** La pagina no se desborda en horizontal (movil). */
export async function hasHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}
