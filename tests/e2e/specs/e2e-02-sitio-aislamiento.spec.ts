import { TENANT_A, TENANT_B } from "@smartprop/test-seed";
import { URLS } from "../environment";
import { expect, test } from "../fixtures";
import { inventoryFingerprint, transition } from "../support/inventory";
import { loginAs } from "../support/catalog";
import { dataOf, publicCall, type PublicCall } from "../support/site-api";
import {
  bodyText,
  comparableNotFound,
  detailUrl,
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * E2E-02 · aislamiento y seguridad de lo PUBLICO (M4-05; SEC-02, SEC-01 por la interfaz, T-revalidate): dos sitios
 * reales (A y B, misma plantilla, mismo build) contra la API real con RLS. Cada sitio solo puede mostrar lo suyo
 * ni por slug, ni por listado, ni por mapa, ni por sitemap, ni por la API que consume. Y la firma del sitio ata el
 * tenant: A no puede pedir B ni con su clave ni con una inventada ni con una firma vencida.
 */

test.describe("E2E-02 · aislamiento visible entre los sitios de A y B", () => {
  test("A no ve nada de B (home, listado, mapa, sitemap, detalle) y B nada de A; pausar en A no mueve a B", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const titleA = uniqueTitle("Casa de Alfa exclusiva");
    const titleB = uniqueTitle("Casa de Beta exclusiva");
    const a = await seedListing({ api, world, db }, "A", {
      title: titleA,
      isFeatured: true,
      geo: { lat: -32.03, lng: -60.3 },
    });
    const b = await seedListing({ api, world, db }, "B", {
      title: titleB,
      isFeatured: true,
      geo: { lat: -32.04, lng: -60.31 },
    });
    await invalidateSite(request, world, "A");
    await invalidateSite(request, world, "B");
    await stubExternalImages(page);

    // Superficies HTML de cada sitio: lo que ve el visitante, sin excepcion, no trae nada del otro.
    const surfaces = (key: "A" | "B") => [
      siteUrlOf(key),
      `${siteUrlOf(key)}/propiedades`,
      `${siteUrlOf(key)}/propiedades?vista=mapa`,
      `${siteUrlOf(key)}/sitemap.xml`,
      `${siteUrlOf(key)}/terminos`,
    ];
    const own = { A: { title: titleA, listing: a }, B: { title: titleB, listing: b } } as const;
    for (const [key, other] of [
      ["A", "B"],
      ["B", "A"],
    ] as const) {
      for (const url of surfaces(key)) {
        const html = await (await request.get(url)).text();
        expect(html, `${url} no debe traer el slug de ${other}`).not.toContain(
          own[other].listing.slug,
        );
        expect(html, `${url} no debe traer el titulo de ${other}`).not.toContain(own[other].title);
        expect(html, `${url} no debe traer el id de ${other}`).not.toContain(
          own[other].listing.listingId,
        );
        const brand = other === "A" ? TENANT_A.name : TENANT_B.name;
        const at = html.indexOf(brand);
        expect(
          at,
          `${url} no debe traer la marca de ${other}: ${JSON.stringify(html.slice(Math.max(0, at - 250), at + 150))}`,
        ).toBe(-1);
      }
      // Lo propio si esta (el control no es vacuo): home, listado y sitemap.
      for (const url of [siteUrlOf(key), `${siteUrlOf(key)}/propiedades`]) {
        expect(await (await request.get(url)).text()).toContain(own[key].title);
      }
      expect(await (await request.get(`${siteUrlOf(key)}/sitemap.xml`)).text()).toContain(
        own[key].listing.slug,
      );
      // Detalle por slug: el del otro tenant es 404 indistinguible de uno inexistente.
      const foreign = await request.get(`${siteUrlOf(key)}/venta/${own[other].listing.slug}`);
      const missing = await request.get(
        `${siteUrlOf(key)}/venta/inexistente-${other.toLowerCase()}-sin-propiedad`,
      );
      expect(foreign.status()).toBe(404);
      expect(missing.status()).toBe(404);
      // Mismo cuerpo VISIBLE (sin los scripts del flujo RSC, cuyo orden de chunks no es determinista) y mismas
      // cabeceras relevantes: el 404 de un slug de B no se distingue de uno que no existe.
      expect(comparableNotFound(await foreign.text(), own[other].listing.slug)).toBe(
        comparableNotFound(
          await missing.text(),
          `inexistente-${other.toLowerCase()}-sin-propiedad`,
        ),
      );
      for (const header of ["content-type", "cache-control", "x-robots-tag"]) {
        expect(foreign.headers()[header], header).toBe(missing.headers()[header]);
      }
    }
    // El mapa en el navegador de A tampoco dibuja el punto de B.
    await page.goto(`${siteUrlOf("A")}/propiedades?vista=mapa`);
    await expect(page.getByRole("region", { name: "Mapa de propiedades" })).toBeVisible();
    expect(await bodyText(page)).not.toContain(titleB);

    // La API que consume cada sitio, firmada con la clave de A: ni el listado, ni el mapa, ni el sitemap, ni las
    // ubicaciones traen una fila de B.
    for (const path of ["/site", "/listings", "/listings/map", "/locations", "/sitemap"]) {
      const reply = await publicCall(request, world, { path, signWith: "A", declare: "A" });
      expect(reply.status, path).toBe(200);
      expect(reply.text, path).not.toContain(b.slug);
      expect(reply.text, path).not.toContain(b.listingId);
      expect(reply.text, path).not.toContain(titleB);
      expect(reply.text, path).not.toContain(TENANT_B.name);
    }
    const map = dataOf<{ points: { id: string }[] }>(
      await publicCall(request, world, { path: "/listings/map", signWith: "A", declare: "A" }),
    );
    expect(map.points.map((p) => p.id)).toContain(a.listingId);
    expect(map.points.map((p) => p.id)).not.toContain(b.listingId);

    // B no cambia por lo que A hace: se pausa la publicacion de A, se revalida A, y la de B sigue intacta y visible.
    const bBefore = await inventoryFingerprint(db, world.tenants.B.id, [b.propertyId]);
    const owner = await loginAs(api, world, world.tenants.A.owner);
    expect((await transition(api, owner, a.listingId, { to: "paused" })).status).toBe(200);
    await invalidateSite(request, world, "A");
    expect((await request.get(detailUrl("A", a))).status()).toBe(404);
    expect(await inventoryFingerprint(db, world.tenants.B.id, [b.propertyId])).toBe(bBefore);
    expect((await request.get(detailUrl("B", b))).status()).toBe(200);
    expect(await (await request.get(`${siteUrlOf("B")}/propiedades`)).text()).toContain(titleB);
  });
});

test.describe("E2E-02 · SEC-02 · las rutas publicas de la API atan el tenant a la firma", () => {
  const ROUTES = [
    "/site",
    "/listings",
    "/listings/map",
    "/locations",
    "/sitemap",
    "/listings/es/cualquier-slug-de-prueba",
  ];

  test("sin firma, firma de A declarando B, firma de B declarando A, clave inventada y firma vencida: 401 en TODAS las rutas", async ({
    world,
    request,
  }) => {
    const variants: [string, Omit<PublicCall, "path">][] = [
      ["sin firma", { signWith: "none", declare: "A" }],
      ["firma de A declarando B", { signWith: "A", declare: "B" }],
      ["firma de B declarando A", { signWith: "B", declare: "A" }],
      ["clave inventada", { signWith: "invented", declare: "A" }],
      ["firma vencida (1 h)", { signWith: "A", declare: "A", skewSeconds: -3600 }],
      ["firma del futuro (1 h)", { signWith: "A", declare: "A", skewSeconds: 3600 }],
    ];
    for (const path of ROUTES) {
      for (const [label, variant] of variants) {
        const reply = await publicCall(request, world, { path, ...variant });
        expect(reply.status, `${path} · ${label}`).toBe(401);
        // Una respuesta de error no lleva datos de ningun tenant ni dice que fallo exactamente.
        expect(reply.text, `${path} · ${label}`).not.toContain(TENANT_A.name);
        expect(reply.text, `${path} · ${label}`).not.toContain(TENANT_B.name);
      }
    }
  });

  test("la clave de A solo abre a A: el control firmado devuelve SUS datos; el tenant NO se toma de la query ni de headers", async ({
    world,
    request,
  }) => {
    const own = await publicCall(request, world, { path: "/site", signWith: "A", declare: "A" });
    expect(own.status).toBe(200);
    expect(own.text).toContain(TENANT_A.name);
    expect(own.text).not.toContain(TENANT_B.name);
    // Con la clave de B, el sitio es el de B.
    const other = await publicCall(request, world, { path: "/site", signWith: "B", declare: "B" });
    expect(other.status).toBe(200);
    expect(other.text).toContain(TENANT_B.name);
    expect(other.text).not.toContain(TENANT_A.name);

    // Un tenantId en la query o en otros headers no cambia el tenant: manda la firma.
    for (const [path, headers] of [
      [`/site?tenantId=${TENANT_B.id}`, {}],
      [`/site?tenant=${TENANT_B.id}`, {}],
      ["/site", { "x-tenant-id": TENANT_B.id }],
      ["/site", { "x-sp-tenant": TENANT_B.id }],
    ] as const) {
      const reply = await publicCall(request, world, {
        path,
        signWith: "A",
        declare: "A",
        headers: { ...headers },
      });
      // O se ignora (200 con A) o se rechaza; nunca devuelve a B.
      expect(reply.text, `${path} ${JSON.stringify(headers)}`).not.toContain(TENANT_B.name);
    }

    // Un tenant inexistente declarado con una clave valida de A: 401 (la firma no coincide con ese tenant).
    const inventedTenant = await request.get(`${URLS.api}/api/v1/public/site`, {
      headers: {
        "x-sp-tenant-id": "00000000-0000-4000-8000-0000000000ff",
        "x-sp-timestamp": String(Math.floor(Date.now() / 1000)),
        "x-sp-nonce": "n".repeat(24),
        "x-sp-signature": "0".repeat(64),
      },
    });
    expect(inventedTenant.status()).toBe(401);
  });

  test("revalidacion del sitio: tags de otro tenant, secreto de otro tenant o sin secreto no invalidan nada", async ({
    world,
    request,
  }) => {
    const a = world.tenants.A;
    const b = world.tenants.B;
    const post = (key: "A" | "B", headers: Record<string, string>, tags: string[]) =>
      request.post(`${siteUrlOf(key)}/api/revalidate`, {
        headers: { "idempotency-key": `sec-${Math.random().toString(36).slice(2)}`, ...headers },
        data: { tags },
      });
    const bearer = (secret: string | null) => ({ authorization: `Bearer ${secret ?? ""}` });

    // Tags de B enviados al sitio de A con el secreto de A: 400 (el sitio solo acepta los de SU tenant).
    expect(
      (await post("A", bearer(a.revalidateSecret), [`tenant:${b.id}:listings`])).status(),
    ).toBe(400);
    // Mezcla: un tag propio y uno ajeno: se rechaza TODO.
    expect(
      (
        await post("A", bearer(a.revalidateSecret), [
          `tenant:${a.id}:listings`,
          `tenant:${b.id}:sitemap`,
        ])
      ).status(),
    ).toBe(400);
    // Tags que no existen.
    expect((await post("A", bearer(a.revalidateSecret), ["tenant:*"])).status()).toBe(400);
    // Secreto de B en el sitio de A (y al reves): 401.
    expect(
      (await post("A", bearer(b.revalidateSecret), [`tenant:${a.id}:listings`])).status(),
    ).toBe(401);
    expect(
      (await post("B", bearer(a.revalidateSecret), [`tenant:${b.id}:listings`])).status(),
    ).toBe(401);
    // Sin Authorization, o con un Bearer vacio: 401.
    expect((await post("A", {}, [`tenant:${a.id}:listings`])).status()).toBe(401);
    expect((await post("A", bearer(""), [`tenant:${a.id}:listings`])).status()).toBe(401);
    // Lo propio si funciona (el control no es vacuo).
    expect(
      (await post("A", bearer(a.revalidateSecret), [`tenant:${a.id}:listings`])).status(),
    ).toBe(200);
    expect(
      (await post("B", bearer(b.revalidateSecret), [`tenant:${b.id}:listings`])).status(),
    ).toBe(200);
  });
});
