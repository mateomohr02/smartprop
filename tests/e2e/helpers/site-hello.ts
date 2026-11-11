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

    test("responde 200, no se indexa y no expone claves ni ids de tenant", async ({
      request,
      siteA,
      siteB,
    }) => {
      const res = await request.get(siteFixture({ siteA, siteB }).url);
      expect(res.status()).toBe(200);
      // Fuera de VERCEL_ENV=production el sitio no se indexa (falla cerrado).
      expect(res.headers()["x-robots-tag"]).toContain("noindex");
      const html = await res.text();
      expect(html).toContain("Sitio en construccion");
      // SITE_API_KEY nunca llega al navegador (ni la propia ni la del otro tenant).
      for (const tenant of [mine, other]) {
        expect(html).not.toContain(tenant.siteApiKey);
        expect(html).not.toContain(tenant.id);
      }
    });

    test("carga en el navegador sin errores de pagina", async ({ page, siteA, siteB }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(siteFixture({ siteA, siteB }).url);
      await expect(page.getByRole("heading", { name: "Sitio en construccion" })).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}
