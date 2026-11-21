import { SITE_ENVS } from "../environment";
import { expect, test } from "../fixtures";
import {
  detailUrl,
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * E2E-02 · mapa del sitio: el origen de las teselas de la CSP se toma en RUNTIME (proxy), no al compilar.
 * El build de la corrida E2E se hace SIN `MAP_TILES_ORIGIN`; el sitio recibe la variable solo al arrancar. Si la CSP se
 * fijara en el build, el `img-src` no la incluiria y el navegador bloquearia las teselas. El navegador no sale a
 * internet: las teselas (`tiles.example.test`) se interceptan, pero la CSP se evalua ANTES de la red, asi que un
 * bloqueo por CSP se ve igual (violacion en consola, ninguna tesela cargada).
 */
const TILES_ORIGIN = SITE_ENVS.A.MAP_TILES_ORIGIN as string;

const cspHeaders = (headers: Array<{ name: string; value: string }>): string[] =>
  headers.filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value);

const directive = (csp: string, name: string): string =>
  csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

test.describe("E2E-02 · mapa: CSP de runtime con el origen de teselas", () => {
  test("img-src incluye MAP_TILES_ORIGIN, hay una sola CSP y el mapa pinta teselas sin violaciones", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    expect(TILES_ORIGIN).toMatch(/^https:\/\//);
    const listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa mapa csp"),
      geo: { lat: -32.040219, lng: -60.317845 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    const violations: string[] = [];
    page.on("console", (message) => {
      if (/content security policy|violates/i.test(message.text())) violations.push(message.text());
    });
    const tileRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().startsWith(`${TILES_ORIGIN}/`)) tileRequests.push(req.url());
    });

    const detail = detailUrl("A", listing);
    for (const url of [`${siteUrlOf("A")}/propiedades?vista=mapa`, detail]) {
      const response = await page.goto(url);
      const csp = cspHeaders((await response?.headersArray()) ?? []);
      expect(csp, `${url}: una sola CSP`).toHaveLength(1);
      expect(directive(csp[0]!, "img-src"), url).toContain(TILES_ORIGIN);
      // Lo demas de la politica sigue igual: sin comodines ni 'unsafe-eval'.
      expect(csp[0]!).toContain("default-src 'self'");
      expect(csp[0]!).not.toContain("'unsafe-eval'");
      expect(directive(csp[0]!, "img-src")).not.toMatch(/ \*( |$)/);

      if (url === detail) {
        await page.getByRole("heading", { name: "Ubicación en el mapa" }).scrollIntoViewIfNeeded();
      }
      await expect(page.locator(".leaflet-container")).toBeVisible();
      await expect(page.locator("img.leaflet-tile-loaded").first()).toBeAttached();
    }
    expect(tileRequests.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  test("toda respuesta (tambien una que no es pagina) trae una sola CSP y con el mismo origen", async ({
    request,
  }) => {
    for (const path of ["/robots.txt", "/no-existe-csp"]) {
      const res = await request.get(`${siteUrlOf("A")}${path}`);
      const csp = cspHeaders(res.headersArray());
      expect(csp, path).toHaveLength(1);
      expect(directive(csp[0]!, "img-src"), path).toContain(TILES_ORIGIN);
    }
  });
});
