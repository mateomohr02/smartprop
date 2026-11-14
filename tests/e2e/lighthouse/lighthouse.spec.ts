import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import { expect, test } from "../fixtures";
import { PNG_1X1 } from "../support/inventory";
import { omegaDetailUrl, omegaUrl, seedOmegaListing, uniqueOmegaTitle } from "../support/omega";
import { invalidateSite } from "../support/site";

/**
 * NF-02 y NF-03 (D8): Lighthouse (version fija en `package.json`) sobre la home y el detalle del sitio de Omega (build de
 * PRODUCCION), en MOBILE (emulacion de telefono, red 4G lenta simulada y CPU 4x mas lenta: los valores por defecto de
 * Lighthouse), con el sitio REAL y la API REAL.
 *  - NF-03: Performance, Accesibilidad, SEO y Best practices >= 90.
 *  - NF-02: Core Web Vitals "bueno": LCP < 2,5 s y CLS < 0,1. INP < 200 ms no se mide en laboratorio: Lighthouse usa TBT
 *    (Total Blocking Time < 200 ms) como su sustituto, y asi se informa.
 * Cada pagina se mide 3 veces (con la cache de ISR ya caliente, como en produccion) y se toma la MEDIANA.
 *
 * Alcance honesto: el servidor es local (sin red real ni CDN) y las fotos y las teselas se sirven desde el propio
 * navegador de la prueba (no salen a internet): mide el peso y la ejecucion de la pagina bajo la red y CPU simuladas,
 * no la latencia de un despliegue real. Los numeros de un despliegue en Vercel con dominio propio se confirman en M11.
 *
 * `LIGHTHOUSE_DIAG=1` imprime el desglose del LCP, el CSS que bloquea el render y el peso de JavaScript (diagnostico).
 */
const RUNS = 3;
const PORT = 9341;

interface Sample {
  performance: number;
  accessibility: number;
  seo: number;
  bestPractices: number;
  lcp: number;
  cls: number;
  tbt: number;
  fcp: number;
}

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

// BUG-M4-05-1: el LCP en laboratorio mobile da 2,6 a 2,9 s (> 2,5 s). Las aserciones estan escritas segun el diseño (D8, NF-02) y
// FALLAN a proposito mientras el defecto siga abierto: este script no forma parte de `pnpm test:e2e` (ni de ningun gate).
test("NF-02 / NF-03 · Lighthouse mobile en la home y el detalle (mediana de 3 corridas)", async ({
  api,
  world,
  db,
  request,
}) => {
  const listing = await seedOmegaListing(
    { api, world, db },
    {
      title: uniqueOmegaTitle("Casa Lighthouse"),
      isFeatured: true,
      geo: { lat: -32.03, lng: -60.3 },
    },
  );
  await invalidateSite(request, world, "F");

  const userDataDir = mkdtempSync(join(tmpdir(), "smartprop-lh-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    args: [`--remote-debugging-port=${String(PORT)}`, "--no-sandbox"],
  });
  try {
    // El navegador de la prueba no sale a internet: fotos y teselas se sirven desde aca (un PNG de 1x1).
    await context.route(/^https:\/\/(res\.cloudinary\.com|tiles\.example\.test)\//, (route) =>
      route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }),
    );
    const pages: [string, string][] = [
      ["home", omegaUrl()],
      ["detalle", omegaDetailUrl(listing, "es")],
    ];
    for (const [name, url] of pages) {
      const warm = await context.newPage();
      await warm.goto(url);
      await warm.close();

      const samples: Sample[] = [];
      for (let run = 0; run < RUNS; run += 1) {
        const result = await lighthouse(url, {
          port: PORT,
          output: "json",
          logLevel: "error",
          formFactor: "mobile",
          onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
        });
        if (!result) throw new Error("Lighthouse no devolvio resultado");
        const { lhr } = result;
        const score = (id: string): number => Math.round((lhr.categories[id]?.score ?? 0) * 100);
        const metric = (id: string): number => lhr.audits[id]?.numericValue ?? Number.NaN;
        samples.push({
          performance: score("performance"),
          accessibility: score("accessibility"),
          seo: score("seo"),
          bestPractices: score("best-practices"),
          lcp: metric("largest-contentful-paint"),
          cls: metric("cumulative-layout-shift"),
          tbt: metric("total-blocking-time"),
          fcp: metric("first-contentful-paint"),
        });
        if (process.env.LIGHTHOUSE_DIAG && run === 0) {
          const lcpItems = (
            lhr.audits["largest-contentful-paint-element"]?.details as
              { items?: { items?: unknown[] }[] } | undefined
          )?.items;
          console.log(
            `LIGHTHOUSE-DIAG ${name} elemento y fases del LCP: ${JSON.stringify(lcpItems)}`,
          );
          for (const id of [
            "render-blocking-resources",
            "total-byte-weight",
            "unused-javascript",
          ]) {
            const audit = lhr.audits[id];
            const items = (audit?.details as { items?: unknown[] } | undefined)?.items ?? [];
            console.log(
              `LIGHTHOUSE-DIAG ${name} ${id}: ${audit?.displayValue ?? ""} ${JSON.stringify(items.slice(0, 4))}`,
            );
          }
        }
      }
      const med = (key: keyof Sample): number => median(samples.map((s) => s[key]));
      console.log(
        `LIGHTHOUSE ${name.padEnd(8)} perf ${med("performance")} · a11y ${med("accessibility")} · seo ${med("seo")} · ` +
          `best-practices ${med("bestPractices")} | LCP ${Math.round(med("lcp"))} ms · CLS ${med("cls").toFixed(3)} · ` +
          `TBT ${Math.round(med("tbt"))} ms (sustituto de INP) · FCP ${Math.round(med("fcp"))} ms ` +
          `| perf por corrida: ${samples.map((s) => s.performance).join("/")}`,
      );
      // NF-03: las cuatro categorias >= 90.
      expect.soft(med("performance"), `NF-03 ${name}: Performance`).toBeGreaterThanOrEqual(90);
      expect.soft(med("accessibility"), `NF-03 ${name}: Accesibilidad`).toBeGreaterThanOrEqual(90);
      expect.soft(med("seo"), `NF-03 ${name}: SEO`).toBeGreaterThanOrEqual(90);
      expect.soft(med("bestPractices"), `NF-03 ${name}: Best practices`).toBeGreaterThanOrEqual(90);
      // NF-02: Core Web Vitals "bueno" (TBT como sustituto de INP en laboratorio).
      expect.soft(med("lcp"), `NF-02 ${name}: LCP (ms)`).toBeLessThan(2500);
      expect.soft(med("cls"), `NF-02 ${name}: CLS`).toBeLessThan(0.1);
      expect.soft(med("tbt"), `NF-02 ${name}: TBT (ms)`).toBeLessThan(200);
    }
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});
