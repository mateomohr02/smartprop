import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePublicSite } from "../src/test-utils/site-dto";
import { startFakeApi, type FakeApi } from "./fake-api";
import {
  SITE_API_KEY,
  SITE_DIR,
  TENANT,
  getWithHost,
  startSite,
  type RunningSite,
} from "./harness";

/**
 * D44: un sitio de demo (`<slug>.demo.smartbusiness.ar`) lleva `noindex` en produccion: cabecera `X-Robots-Tag`,
 * `<meta robots>` y sitemap vacio (`robots.txt` es estatico y lo cubre `src/config/demo-site.test.ts`). Se
 * compara con un sitio real en produccion.
 */
const DEMO_ORIGIN = "https://editorial.demo.smartbusiness.ar";
const REAL_ORIGIN = "https://www.inmobiliaria-ejemplo.com.ar";
// Una pagina que se renderiza por pedido: las paginas ISR (la home) comparten la cache de `.next` entre instancias.
const PAGE = "/propiedades";

describe("sitio de demo compilado (D44): noindex", () => {
  let api: FakeApi;
  let demo: RunningSite;
  let real: RunningSite;
  const at = (site: RunningSite, origin: string, path: string) =>
    getWithHost(site.port, path, new URL(origin).host);

  beforeAll(async () => {
    if (!existsSync(`${SITE_DIR}.next/BUILD_ID`)) {
      throw new Error("Falta el build: corre `pnpm --filter @smartprop/site build` antes del humo");
    }
    api = await startFakeApi({
      tenantId: TENANT,
      siteApiKey: SITE_API_KEY,
      site: makePublicSite(),
    });
    demo = await startSite({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: DEMO_ORIGIN }, api);
    real = await startSite({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: REAL_ORIGIN }, api);
  });

  afterAll(async () => {
    await Promise.all([demo?.stop(), real?.stop()]);
    await api?.close();
  });

  it("el listado de una demo lleva X-Robots-Tag y meta robots noindex", async () => {
    const res = await at(demo, DEMO_ORIGIN, PAGE);
    expect(res.status, demo.log()).toBe(200);
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(res.body).toMatch(/<meta name="robots" content="noindex, nofollow"\/?>/);
    expect(res.body).toContain('data-template="classic"');
  });

  it("el sitemap de una demo esta vacio", async () => {
    // (`robots.txt` es estatico: se genera al compilar con el entorno del despliegue; ver `demo-site.test.ts`.)
    const sitemap = await at(demo, DEMO_ORIGIN, "/sitemap.xml");
    expect(sitemap.status, demo.log()).toBe(200);
    expect(sitemap.body).not.toContain("<loc>");
  });

  it("un sitio real en produccion no lleva noindex", async () => {
    const res = await at(real, REAL_ORIGIN, PAGE);
    // (El `X-Robots-Tag` fuera de produccion lo fija `next.config` al compilar: no se compara aca.)
    expect(res.body).not.toMatch(/<meta name="robots" content="noindex/);
  });
});
