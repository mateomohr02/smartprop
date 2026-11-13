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

    test("POST /api/revalidate sin secreto responde 401 o 500 (nunca 200) y no revalida", async ({
      request,
      siteA,
      siteB,
    }) => {
      const res = await request.post(`${siteFixture({ siteA, siteB }).url}/api/revalidate`, {
        data: { tags: [`tenant:${mine.id}:site`] },
      });
      // 401 si el sitio tiene REVALIDATE_SECRET; 500 generico si el entorno de la corrida no lo define todavia.
      expect([401, 500]).toContain(res.status());
    });
  });
}
