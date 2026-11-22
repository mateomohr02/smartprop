import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { expect, test } from "../fixtures";

/**
 * NF-02 y NF-03 sobre el sitio comercial de smartbusiness.ar/smartprop (M10-01): Lighthouse mobile (version fija en
 * `tools/lighthouse`) sobre home, planes, como funciona, contacto, ingresar y privacidad, build de PRODUCCION de `apps/smartprop`, mediana de 3
 * corridas. Performance, Accesibilidad y Best practices >= 90; LCP < 2,5 s, CLS < 0,1 y TBT < 200 ms (sustituto de INP).
 *
 * SEO: el E2E no define `VERCEL_ENV=production` (el sitio comercial se niega a construirse en produccion con precios de
 * prueba, ver `readiness.ts`), asi que todo lleva `noindex` y la auditoria `is-crawlable` falla A PROPOSITO. Se exige
 * que TODAS las demas auditorias de SEO pasen (puntaje 1 o no aplica); la indexacion de produccion la cubren las
 * pruebas unitarias (`noindex.test`, `seo.test`).
 *
 * Alcance honesto: servidor local, sin red real ni CDN. Los numeros de un despliegue real se confirman en M11.
 * Se corre aparte (`pnpm --filter @smartprop/e2e test:lighthouse -- lighthouse-comercial.spec.ts`; `LIGHTHOUSE_ONLY=contacto` mide una
 * sola pagina); no forma parte de `pnpm test:e2e`.
 */
const RUNS = Number(process.env.LIGHTHOUSE_RUNS ?? 3);
const PORT = 9342;
const TOOL_DIR = fileURLToPath(new URL("../tools/lighthouse", import.meta.url));

interface AuditRef {
  id: string;
}
interface LighthouseReport {
  categories: Record<string, { score: number | null; auditRefs?: AuditRef[] } | undefined>;
  audits: Record<
    string,
    { score: number | null; scoreDisplayMode?: string; numericValue?: number } | undefined
  >;
}

function ensureInstalled(): void {
  if (existsSync(join(TOOL_DIR, "node_modules", "lighthouse"))) return;
  const install = spawnSync("npm", ["install", "--no-package-lock", "--no-audit", "--no-fund"], {
    cwd: TOOL_DIR,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  if (install.status !== 0) {
    throw new Error(`npm install de Lighthouse fallo: ${install.stderr.slice(-800)}`);
  }
}

function runLighthouse(url: string): Promise<LighthouseReport> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(TOOL_DIR, "run.mjs"), url, String(PORT)]);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `Lighthouse fallo (${String(code)}): ${Buffer.concat(err).toString("utf8").slice(-800)}`,
          ),
        );
        return;
      }
      resolve(JSON.parse(Buffer.concat(out).toString("utf8")) as LighthouseReport);
    });
  });
}

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Auditorias de SEO que no pasan, sin contar `is-crawlable` (noindex fuera de produccion). */
function failingSeoAudits(lhr: LighthouseReport): string[] {
  const refs = lhr.categories["seo"]?.auditRefs ?? [];
  return refs
    .map((ref) => ref.id)
    .filter((id) => id !== "is-crawlable")
    .filter((id) => {
      const audit = lhr.audits[id];
      if (!audit) return false;
      const mode = audit.scoreDisplayMode;
      if (mode === "notApplicable" || mode === "manual" || mode === "informative") return false;
      return audit.score !== 1;
    });
}

test("NF-02 / NF-03 · Lighthouse mobile en el sitio comercial (mediana de 3 corridas)", async ({
  smartpropUrl,
}) => {
  ensureInstalled();
  const userDataDir = mkdtempSync(join(tmpdir(), "smartprop-lh-comercial-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    args: [`--remote-debugging-port=${String(PORT)}`, "--no-sandbox"],
  });
  try {
    const pages: [string, string][] = [
      ["home", smartpropUrl],
      ["planes", `${smartpropUrl}/planes`],
      ["como-funciona", `${smartpropUrl}/como-funciona`],
      ["contacto", `${smartpropUrl}/contacto`],
      ["ingresar", `${smartpropUrl}/ingresar`],
      ["privacidad", `${smartpropUrl}/privacidad`],
    ];
    // `LIGHTHOUSE_ONLY=planes,ingresar` mide solo esas paginas; `LIGHTHOUSE_REPORT_DIR=<carpeta>` guarda el informe JSON de cada corrida.
    const only = process.env.LIGHTHOUSE_ONLY?.split(",");
    const reportDir = process.env.LIGHTHOUSE_REPORT_DIR;
    if (reportDir) mkdirSync(reportDir, { recursive: true });
    for (const [name, url] of pages.filter(([n]) => !only || only.includes(n))) {
      const warm = await context.newPage();
      await warm.goto(url);
      await warm.close();

      const rows: Record<string, number>[] = [];
      let seoFailures: string[] = [];
      for (let run = 0; run < RUNS; run += 1) {
        const lhr = await runLighthouse(url);
        if (reportDir) {
          writeFileSync(join(reportDir, `${name}-run${String(run)}.json`), JSON.stringify(lhr));
        }
        const score = (id: string): number => Math.round((lhr.categories[id]?.score ?? 0) * 100);
        const metric = (id: string): number => lhr.audits[id]?.numericValue ?? Number.NaN;
        rows.push({
          performance: score("performance"),
          accessibility: score("accessibility"),
          bestPractices: score("best-practices"),
          lcp: metric("largest-contentful-paint"),
          cls: metric("cumulative-layout-shift"),
          tbt: metric("total-blocking-time"),
        });
        seoFailures = failingSeoAudits(lhr);
      }
      const med = (key: string): number => median(rows.map((r) => r[key]!));
      console.log(
        `LIGHTHOUSE ${name.padEnd(14)} perf ${med("performance")} · a11y ${med("accessibility")} · best-practices ${med("bestPractices")} | ` +
          `LCP ${Math.round(med("lcp"))} ms · CLS ${med("cls").toFixed(3)} · TBT ${Math.round(med("tbt"))} ms | ` +
          `SEO (sin is-crawlable) falla: ${seoFailures.length === 0 ? "nada" : seoFailures.join(", ")}`,
      );
      expect.soft(med("performance"), `NF-03 ${name}: Performance`).toBeGreaterThanOrEqual(90);
      expect.soft(med("accessibility"), `NF-03 ${name}: Accesibilidad`).toBeGreaterThanOrEqual(90);
      expect.soft(med("bestPractices"), `NF-03 ${name}: Best practices`).toBeGreaterThanOrEqual(90);
      expect.soft(seoFailures, `NF-03 ${name}: SEO (salvo is-crawlable)`).toEqual([]);
      expect.soft(med("lcp"), `NF-02 ${name}: LCP (ms)`).toBeLessThan(2500);
      expect.soft(med("cls"), `NF-02 ${name}: CLS`).toBeLessThan(0.1);
      expect.soft(med("tbt"), `NF-02 ${name}: TBT (ms)`).toBeLessThan(200);
    }
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});
