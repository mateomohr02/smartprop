import type { APIRequestContext } from "@playwright/test";
import { TENANT_A, TENANT_B } from "@smartprop/test-seed";
import { SITE_ENVS } from "../environment";
import { expect, test } from "../fixtures";

/**
 * "Hola mundo" del sitio de un tenant. Se registra una vez por tenant (specs/site-a, specs/site-b):
 * misma plantilla, instancias distintas.
 */
export function registerSiteHello(key: "A" | "B"): void {
  const mine = key === "A" ? TENANT_A : TENANT_B;
  const other = key === "A" ? TENANT_B : TENANT_A;
  const siteFixture = (f: { siteA: { url: string }; siteB: { url: string } }) =>
    key === "A" ? f.siteA : f.siteB;

  test.describe(`M0 · sitio del tenant ${key}`, () => {
    test("se levanta con SU TENANT_ID y SU clave, distintos de los del otro tenant", () => {
      // Verificacion de configuracion: el sitio aun no expone el tenant hacia afuera (ver
      // tests/README.md, "Pendiente M4"). Garantiza que las dos instancias no comparten entorno.
      expect(SITE_ENVS[key].TENANT_ID).toBe(mine.id);
      expect(SITE_ENVS[key].SITE_API_KEY).toBe(mine.siteApiKey);
      expect(SITE_ENVS[key].TENANT_ID).not.toBe(other.id);
      expect(SITE_ENVS[key].SITE_API_KEY).not.toBe(other.siteApiKey);
    });

    // La home ya no es el placeholder de M0: dibuja la configuracion publicada pidiendola a la API (M4-03), asi que
    // depende del seed de TenantSite de M4-02. Hasta entonces (y el E2E de la home, M4-05) estas pruebas usan
    // rutas que no consultan la API.
    test("no se indexa, lleva cabeceras de seguridad y no expone claves ni ids de tenant", async ({
      request,
      siteA,
      siteB,
    }) => {
      const res = await request.get(`${siteFixture({ siteA, siteB }).url}/robots.txt`);
      expect(res.status()).toBe(200);
      // Fuera de VERCEL_ENV=production el sitio no se indexa (falla cerrado).
      expect(res.headers()["x-robots-tag"]).toContain("noindex");
      expect(res.headers()["content-security-policy"]).toContain("default-src 'self'");
      expect(res.headers()["x-content-type-options"]).toBe("nosniff");
      const body = await res.text();
      expect(body).toMatch(/Disallow: \//);
      // SITE_API_KEY nunca llega al navegador (ni la propia ni la del otro tenant).
      for (const tenant of [mine, other]) {
        expect(body).not.toContain(tenant.siteApiKey);
        expect(body).not.toContain(tenant.id);
      }
    });

    test.describe("POST /api/revalidate (contrato del worker, L08)", () => {
      const url = (f: { siteA: { url: string }; siteB: { url: string } }) =>
        `${siteFixture(f).url}/api/revalidate`;
      const secret = () => {
        const value = SITE_ENVS[key].REVALIDATE_SECRET;
        if (!value) throw new Error("El sitio de la corrida no recibio REVALIDATE_SECRET");
        return value;
      };
      const post = (
        request: APIRequestContext,
        target: string,
        tags: string[],
        authorization?: string,
      ) =>
        request.post(target, {
          headers: {
            ...(authorization ? { authorization } : {}),
            "idempotency-key": `site-hello-${key}-${String(Math.random()).slice(2)}`,
          },
          data: { tags },
        });

      test("sin Bearer responde exactamente 401", async ({ request, siteA, siteB }) => {
        const res = await post(request, url({ siteA, siteB }), [`tenant:${mine.id}:site`]);
        expect(res.status()).toBe(401);
      });

      test("con un Bearer incorrecto responde exactamente 401", async ({
        request,
        siteA,
        siteB,
      }) => {
        const res = await post(
          request,
          url({ siteA, siteB }),
          [`tenant:${mine.id}:site`],
          `Bearer ${secret().slice(0, -1)}x`,
        );
        expect(res.status()).toBe(401);
      });

      test("con el Bearer correcto y un tag de OTRO tenant responde exactamente 400", async ({
        request,
        siteA,
        siteB,
      }) => {
        const res = await post(
          request,
          url({ siteA, siteB }),
          [`tenant:${other.id}:listings`],
          `Bearer ${secret()}`,
        );
        expect(res.status()).toBe(400);
      });

      test("con el Bearer correcto y un tag propio responde exactamente 200", async ({
        request,
        siteA,
        siteB,
      }) => {
        const res = await post(
          request,
          url({ siteA, siteB }),
          [`tenant:${mine.id}:listings`],
          `Bearer ${secret()}`,
        );
        expect(res.status()).toBe(200);
        expect(await res.json()).toEqual({ status: "success", data: { revalidated: 1 } });
      });

      test("el secreto del OTRO tenant no sirve (cada sitio tiene el suyo)", async ({
        request,
        siteA,
        siteB,
      }) => {
        const otherSecret = SITE_ENVS[key === "A" ? "B" : "A"].REVALIDATE_SECRET;
        const res = await post(
          request,
          url({ siteA, siteB }),
          [`tenant:${mine.id}:listings`],
          `Bearer ${otherSecret ?? ""}`,
        );
        expect(res.status()).toBe(401);
      });
    });
  });
}
