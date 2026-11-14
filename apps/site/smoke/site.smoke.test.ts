import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePublicSite } from "../src/test-utils/site-dto";
import { startFakeApi, type FakeApi } from "./fake-api";

/**
 * Prueba de humo del sitio COMPILADO contra una API falsa que verifica la firma HMAC: proxy firmado, ISR con
 * tags, `/api/revalidate`, idiomas, 404, noindex, 301 al dominio canonico y que el HTML no traiga scripts de
 * terceros. Requiere `next build` previo.
 */
const SITE_DIR = fileURLToPath(new URL("..", import.meta.url));
const NEXT_BIN = createRequire(import.meta.url).resolve("next/dist/bin/next");

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const OTHER_TENANT = "7a0d1c3e-2b4f-4a6c-8e9d-0f1a2b3c4d5e";
// Secretos aleatorios por corrida: nada que parezca una credencial en el repo.
const SITE_API_KEY = randomBytes(24).toString("hex");
const REVALIDATE_SECRET = randomBytes(24).toString("hex");
const CANONICAL = "https://www.inmobiliaria-ejemplo.com.ar";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

interface RunningSite {
  url: string;
  port: number;
  stop(): Promise<void>;
  log(): string;
}

async function startSite(env: Record<string, string>, api: FakeApi): Promise<RunningSite> {
  const port = await freePort();
  let output = "";
  const child: ChildProcess = spawn(
    process.execPath,
    [NEXT_BIN, "start", "-p", String(port), "-H", "127.0.0.1"],
    {
      cwd: SITE_DIR,
      env: {
        PATH: process.env.PATH ?? "",
        SystemRoot: process.env.SystemRoot ?? "",
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        API_URL: api.url,
        TENANT_ID: TENANT,
        SITE_API_KEY,
        REVALIDATE_SECRET,
        NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${String(port)}`,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout?.on("data", (d: Buffer) => (output += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (output += d.toString()));

  const url = `http://127.0.0.1:${String(port)}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      // En produccion el host 127.0.0.1 redirige (301) al dominio canonico: eso tambien es "arriba".
      const probe = await fetch(`${url}/robots.txt`, { redirect: "manual" });
      if (probe.status === 200 || probe.status === 301) break;
    } catch {
      // todavia no escucha
    }
    if (Date.now() > deadline || child.exitCode !== null)
      throw new Error(`El sitio no arranco:\n${output}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    url,
    port,
    log: () => output,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}

interface RawResponse {
  status: number;
  location: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** GET con `Host` arbitrario (fetch no deja pisarlo). */
function getWithHost(port: number, path: string, host: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, headers: { host } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          location: res.headers.location,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

const revalidate = (site: RunningSite, tags: string[], headers: Record<string, string> = {}) =>
  fetch(`${site.url}/api/revalidate`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${REVALIDATE_SECRET}`,
      "idempotency-key": `smoke-${String(Math.random()).slice(2)}`,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ tags }),
  });

const siteHits = (api: FakeApi) => api.hits.get("/api/v1/public/site") ?? 0;

describe("sitio compilado (humo)", () => {
  let api: FakeApi;
  let site: RunningSite;
  let prod: RunningSite;

  beforeAll(async () => {
    if (!existsSync(`${SITE_DIR}.next/BUILD_ID`)) {
      throw new Error(
        "Falta el build: corre `pnpm --filter @smartprop/site build` antes de la prueba de humo",
      );
    }
    api = await startFakeApi({
      tenantId: TENANT,
      siteApiKey: SITE_API_KEY,
      site: makePublicSite(),
    });
    site = await startSite({}, api);
    prod = await startSite({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: CANONICAL }, api);
  });

  afterAll(async () => {
    await Promise.all([site?.stop(), prod?.stop()]);
    await api?.close();
  });

  describe("proxy firmado e ISR", () => {
    it("la home sale de la API firmada, con tema, idioma, marca y secciones", async () => {
      const res = await fetch(`${site.url}/`);
      const html = await res.text();
      if (res.status !== 200) await new Promise((r) => setTimeout(r, 2000));
      expect(res.status, site.log()).toBe(200);
      expect(html).toContain('<html lang="es-AR"');
      expect(html).toContain("Inmobiliaria Ejemplo");
      expect(html).toContain("Tu proxima casa");
      expect(html).toContain("--color-primary:#1D4ED8");
      expect(html).toContain('href="#contenido"');
      expect(html).toContain('<main id="contenido"');
      // Sin precarga de las 5 fuentes del catalogo (ver lib/theme/fonts.ts).
      expect(html).not.toContain('as="font"');
      // (Sin asertar la cantidad de llamadas: una cache de ISR de una corrida anterior en .next puede servir la home.)
      expect(api.rejected.count).toBe(0);
    });

    it("una segunda visita se sirve de la cache de ISR: no vuelve a llamar a la API", async () => {
      await fetch(`${site.url}/`);
      const before = siteHits(api);
      for (let i = 0; i < 3; i++) expect((await fetch(`${site.url}/`)).status).toBe(200);
      expect(siteHits(api)).toBe(before);
    });

    it("ni la clave HMAC, ni el secreto, ni el tenant llegan al navegador", async () => {
      const html = await (await fetch(`${site.url}/`)).text();
      for (const secret of [SITE_API_KEY, REVALIDATE_SECRET, TENANT])
        expect(html).not.toContain(secret);
    });

    it("sin tracking el HTML no trae banner, scripts de terceros ni cookies", async () => {
      const res = await fetch(`${site.url}/`);
      const html = await res.text();
      expect(html).not.toMatch(
        /googletagmanager|google-analytics|connect\.facebook|fbevents|sp_consent/,
      );
      expect(res.headers.get("set-cookie")).toBeNull();
    });
  });

  describe("cabeceras", () => {
    it("fuera de produccion: noindex, CSP y seguridad; robots bloquea todo", async () => {
      const res = await fetch(`${site.url}/`);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("https://res.cloudinary.com");
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-powered-by")).toBeNull();
      const robots = await (await fetch(`${site.url}/robots.txt`)).text();
      expect(robots).toMatch(/User-Agent: \*\s+Disallow: \//i);
      expect(robots).not.toContain("Sitemap");
    });
  });

  describe("idiomas (D1.4)", () => {
    it("el idioma secundario va con prefijo, en su idioma y con hreflang", async () => {
      const res = await fetch(`${site.url}/pt`);
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(html).toContain('<html lang="pt-BR"');
      expect(html).toContain("Tu proxima casa (pt)");
      expect(html).toContain("Ir para o conteúdo");
      expect(html).toMatch(/hrefLang="es-AR"|hreflang="es-AR"/);
      expect(html).toMatch(/hrefLang="pt-BR"|hreflang="pt-BR"/);
      expect(html).toMatch(/hrefLang="x-default"|hreflang="x-default"/);
      expect(html).toMatch(/rel="canonical" href="[^"]*\/pt"/);
    });

    it("el canonico del idioma principal no lleva prefijo", async () => {
      const html = await (await fetch(`${site.url}/`)).text();
      expect(html).toMatch(/rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/?"/);
    });

    it("un idioma no habilitado es 404", async () => {
      expect((await fetch(`${site.url}/en`)).status).toBe(404);
    });

    it("/_default pedido a mano es 404 (contenido duplicado)", async () => {
      expect((await fetch(`${site.url}/_default`)).status).toBe(404);
      expect((await fetch(`${site.url}/_default/x`)).status).toBe(404);
    });

    it("una ruta desconocida es 404 dentro del layout del tenant", async () => {
      const res = await fetch(`${site.url}/no-existe/en-ningun-lado`);
      const html = await res.text();
      expect(res.status).toBe(404);
      expect(html).toContain("No encontramos esta página");
      expect(html).toContain("--color-primary:#1D4ED8");
    });
  });

  describe("una llamada firmada a la API por request? (ISR / Data Cache)", () => {
    // Los headers x-sp-nonce/timestamp/signature cambian en cada fetch y Next los incluye en la clave del Data
    // Cache (el fetch nunca acierta): la config se cachea con unstable_cache y las paginas con ISR (lib/api/public.ts).
    it.each([
      ["home", "/"],
      ["idioma secundario", "/pt"],
      ["ruta desconocida", "/no-existe/ruta-uno"],
      ["ruta desconocida profunda", "/a/b/c/d"],
      ["segmento interno", "/_default/cualquiera"],
      ["idioma no habilitado", "/en"],
    ])(
      "%s: el segundo y siguientes pedidos al mismo recurso no llaman a la API",
      async (_n, path) => {
        await fetch(`${site.url}${path}`);
        const before = siteHits(api);
        for (let i = 0; i < 5; i++) await fetch(`${site.url}${path}`);
        expect(siteHits(api)).toBe(before);
      },
    );

    it("URLs desconocidas NUEVAS (infinitas para un bot) no llaman a la API: la config esta en unstable_cache", async () => {
      await fetch(`${site.url}/`); // la config ya esta cacheada
      const before = siteHits(api);
      const unique = String(Date.now());
      for (let i = 0; i < 8; i++) {
        const res = await fetch(`${site.url}/ruta-${unique}-${String(i)}/x`);
        expect(res.status).toBe(404);
      }
      expect(siteHits(api)).toBe(before);
    });

    it("la home en un idioma que aun no se pidio tampoco llama a la API", async () => {
      const before = siteHits(api);
      await fetch(`${site.url}/pt`);
      expect(siteHits(api)).toBe(before);
    });
  });

  describe("POST /api/revalidate", () => {
    const siteTag = `tenant:${TENANT}:site`;

    it("sin secreto o con secreto incorrecto: 401 sin detalle", async () => {
      for (const authorization of [undefined, "Bearer incorrecto", `Basic ${REVALIDATE_SECRET}`]) {
        const res = await revalidate(
          site,
          [siteTag],
          authorization ? { authorization } : { authorization: "" },
        );
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({
          status: "fail",
          message: "No autorizado",
          code: "UNAUTHORIZED",
        });
      }
    });

    it("rechaza tags de otro tenant y tags desconocidos (400)", async () => {
      expect((await revalidate(site, [`tenant:${OTHER_TENANT}:site`])).status).toBe(400);
      expect((await revalidate(site, ["cualquier-cosa"])).status).toBe(400);
    });

    it("solo acepta POST", async () => {
      const res = await fetch(`${site.url}/api/revalidate`, {
        headers: { authorization: `Bearer ${REVALIDATE_SECRET}` },
      });
      expect(res.status).toBe(405);
    });

    it("FUN-06 (parte sitio): invalidar `tenant:<id>:site` hace que la proxima visita muestre la config nueva", async () => {
      await fetch(`${site.url}/`);
      expect(await (await fetch(`${site.url}/`)).text()).toContain("Tu proxima casa");

      api.setSite(
        makePublicSite({
          version: 4,
          sections: [
            { type: "hero", props: { headline: { es: "Titular NUEVO" }, showSearch: true } },
          ],
        }),
      );
      // Antes de revalidar se sigue sirviendo la version cacheada.
      expect(await (await fetch(`${site.url}/`)).text()).toContain("Tu proxima casa");

      const before = siteHits(api);
      const res = await revalidate(site, [siteTag]);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "success", data: { revalidated: 1 } });

      const html = await (await fetch(`${site.url}/`)).text();
      expect(html).toContain("Titular NUEVO");
      expect(html).not.toContain("Tu proxima casa");
      expect(siteHits(api)).toBeGreaterThan(before);
    });

    it("repetir la misma Idempotency-Key es 200", async () => {
      const key = { "idempotency-key": "smoke-repetida" };
      expect((await revalidate(site, [siteTag], key)).status).toBe(200);
      expect((await revalidate(site, [siteTag], key)).status).toBe(200);
    });
  });

  describe("301 al dominio canonico (produccion)", () => {
    it.each([
      ["*.vercel.app", "inmobiliaria-ejemplo-abc.vercel.app"],
      ["sin www", "inmobiliaria-ejemplo.com.ar"],
    ])("%s redirige 301 con ruta y query", async (_name, host) => {
      const res = await getWithHost(prod.port, "/pt/venda/casa?x=1", host);
      expect(res.status).toBe(301);
      expect(res.location).toBe(`${CANONICAL}/pt/venda/casa?x=1`);
    });

    it("el host canonico no redirige", async () => {
      const res = await getWithHost(prod.port, "/robots.txt", new URL(CANONICAL).host);
      expect(res.status).toBe(200);
    });

    it("/api/revalidate no se redirige aunque llegue por otro host", async () => {
      const res = await getWithHost(prod.port, "/api/revalidate", "x.vercel.app");
      expect(res.status).toBe(405);
    });
  });

  describe("tenant con tracking (RT-07)", () => {
    it("el HTML inicial no incluye ningun script de terceros aunque el tenant tenga ids; el banner es de cliente", async () => {
      api.setSite(
        makePublicSite({
          tracking: {
            ga4MeasurementId: "G-ABCD1234",
            metaPixelId: "123456789012",
            gtmContainerId: "GTM-ABC123",
          },
        }),
      );
      expect((await revalidate(site, [`tenant:${TENANT}:site`])).status).toBe(200);
      const res = await fetch(`${site.url}/`);
      const html = await res.text();
      expect(res.status).toBe(200);
      expect(html).not.toMatch(
        /googletagmanager\.com\/(gtag|gtm)|connect\.facebook\.net\/[^"]*fbevents/,
      );
      // Los ids son publicos (van en las props del cliente), pero ninguna etiqueta ni host de terceros.
      expect(html).not.toMatch(/googletagmanager|google-analytics|connect.facebook|fbevents/);
      expect(res.headers.get("set-cookie")).toBeNull();
    });
  });
});
