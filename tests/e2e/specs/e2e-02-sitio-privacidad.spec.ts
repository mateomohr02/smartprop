import { expect, test } from "../fixtures";
import { dataOf, publicCall } from "../support/site-api";
import {
  detailUrl,
  invalidateSite,
  seedListing,
  siteUrlOf,
  uniqueTitle,
  type SeededListing,
} from "../support/site";

/**
 * E2E-02 · privacidad de lo PUBLICO (M4-05; RF-02, RF-01, D8, D7): lo que el sitio nunca puede revelar, mirado en TODAS
 * las superficies (HTML de home, listado, mapa y detalle, JSON-LD, metadata, sitemap) y en el JSON de la API que las
 * alimenta. Sitio real de A + API real; la API se consulta firmada con la clave de A, como lo hace el sitio.
 *
 *  - Ubicacion aproximada: el centro del circulo es funcion de la CELDA, no del punto (las unidades de un mismo
 *    edificio comparten el centro y promediar no converge); nunca la direccion ni el punto real.
 *  - Precio oculto: sin monto ni moneda en ninguna superficie, y fuera de filtros y de orden por precio.
 *  - Sin datos del agente.
 */

interface MapPoint {
  id: string;
  geo: { precision: "exact" | "approximate"; lat: number; lng: number; radiusMeters?: number };
}
const mapOf = async (
  request: Parameters<typeof publicCall>[0],
  world: Parameters<typeof publicCall>[1],
): Promise<Map<string, MapPoint>> => {
  const reply = await publicCall(request, world, {
    path: "/listings/map",
    signWith: "A",
    declare: "A",
  });
  expect(reply.status).toBe(200);
  return new Map(dataOf<{ points: MapPoint[] }>(reply).points.map((p) => [p.id, p]));
};

/** Distancia en metros entre dos puntos (haversine). */
function meters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

test.describe("E2E-02 · privacidad · ubicacion aproximada", () => {
  const REAL = { lat: -32.030117, lng: -60.307743 };
  const FAR = { lat: -32.043117, lng: -60.307743 }; // ~1,4 km al sur (6 decimales: su prefijo no coincide con un centro cercano)

  test("las unidades de un mismo edificio comparten el MISMO centro, que no es el punto real; nunca la direccion ni el punto exacto", async ({
    api,
    world,
    db,
    request,
  }) => {
    const unit1 = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Depto 1A del edificio"),
      address: "Edificio Reservado 4455 1A",
      geo: REAL,
      showExactLocation: false,
    });
    const unit2 = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Depto 2B del edificio"),
      address: "Edificio Reservado 4455 2B",
      geo: REAL,
      showExactLocation: false,
    });
    const far = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa lejana"),
      address: "Calle Lejana 8899",
      geo: FAR,
      showExactLocation: false,
    });
    const exact = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa de ubicacion exacta"),
      address: "Calle Publica 7788",
      geo: { lat: -32.05, lng: -60.35 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");

    const points = await mapOf(request, world);
    const p1 = points.get(unit1.listingId)!;
    const p2 = points.get(unit2.listingId)!;
    const pFar = points.get(far.listingId)!;
    const pExact = points.get(exact.listingId)!;
    for (const p of [p1, p2, pFar]) {
      expect(p.geo.precision).toBe("approximate");
      expect(p.geo.radiusMeters).toBe(300);
    }
    // Mismo edificio => mismo centro, exactamente (el centro es de la celda, no del inmueble).
    expect(p1.geo.lat).toBe(p2.geo.lat);
    expect(p1.geo.lng).toBe(p2.geo.lng);
    // El centro NO es el punto real y el punto real queda dentro del circulo (a menos de ~191 m del centro).
    expect(p1.geo.lat !== REAL.lat || p1.geo.lng !== REAL.lng).toBe(true);
    expect(meters(p1.geo, REAL)).toBeLessThan(200);
    // Otra cuadra, otro centro.
    expect(pFar.geo.lat !== p1.geo.lat || pFar.geo.lng !== p1.geo.lng).toBe(true);
    expect(meters(pFar.geo, FAR)).toBeLessThan(200);
    // Promediar pedidos no converge: cada pedido devuelve el mismo centro.
    for (let n = 0; n < 4; n += 1) {
      const again = (await mapOf(request, world)).get(unit1.listingId)!;
      expect([again.geo.lat, again.geo.lng]).toEqual([p1.geo.lat, p1.geo.lng]);
    }
    // La exacta (showExactLocation) si trae su punto.
    expect(pExact.geo.precision).toBe("exact");
    expect(pExact.geo.lat).toBe(-32.05);
    expect(pExact.geo.lng).toBe(-60.35);

    // El detalle de la aproximada: ubicacion aproximada, sin `address`, mismo centro que el mapa.
    const detail = await publicCall(request, world, {
      path: `/listings/es/${unit1.slug}`,
      signWith: "A",
      declare: "A",
    });
    expect(detail.status).toBe(200);
    const location = dataOf<{ location: Record<string, unknown> & { geo: MapPoint["geo"] } }>(
      detail,
    ).location;
    expect(location.precision).toBe("approximate");
    expect("address" in location).toBe(false);
    expect([location.geo.lat, location.geo.lng]).toEqual([p1.geo.lat, p1.geo.lng]);

    // Ninguna superficie (HTML del sitio y JSON de la API) trae la direccion ni el punto real de las aproximadas.
    const secrets = [
      "Edificio Reservado",
      "Calle Lejana",
      String(REAL.lat),
      String(REAL.lng),
      String(FAR.lat),
    ];
    const urls = [
      siteUrlOf("A"),
      `${siteUrlOf("A")}/propiedades`,
      `${siteUrlOf("A")}/propiedades?vista=mapa`,
      detailUrl("A", unit1),
      detailUrl("A", unit2),
      detailUrl("A", far),
      `${siteUrlOf("A")}/sitemap.xml`,
    ];
    for (const url of urls) {
      const html = await (await request.get(url)).text();
      for (const secret of secrets)
        expect(html, `${url} no debe traer ${secret}`).not.toContain(secret);
    }
    for (const path of ["/listings", "/listings/map", "/sitemap", `/listings/es/${unit2.slug}`]) {
      const reply = await publicCall(request, world, { path, signWith: "A", declare: "A" });
      for (const secret of secrets)
        expect(reply.text, `${path} no debe traer ${secret}`).not.toContain(secret);
    }
    // El JSON-LD de la aproximada no declara calle ni coordenadas: solo el pais y el nombre de la localidad.
    const ld = jsonLd(await (await request.get(detailUrl("A", unit1))).text());
    expect(JSON.stringify(ld)).not.toMatch(/"geo"|latitude|longitude|streetAddress|Reservado/i);
    const place = (ld[0] as { contentLocation?: { address?: Record<string, string> } })
      .contentLocation;
    const address = place?.address ?? (ld[0] as { address?: Record<string, string> }).address;
    for (const key of Object.keys(address ?? {})) {
      expect(["@type", "addressCountry", "addressLocality"], `address.${key}`).toContain(key);
    }
  });
});

/** Todos los bloques JSON-LD de un HTML. */
function jsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(
    /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    out.push(JSON.parse(m[1]!));
  }
  return out;
}

test.describe("E2E-02 · privacidad · precio oculto", () => {
  test("sin monto ni moneda en HTML, JSON-LD, metadata, sitemap ni JSON de la API; fuera de filtros y de orden por precio", async ({
    api,
    world,
    db,
    request,
  }) => {
    const hiddenTitle = uniqueTitle("Casa precio reservado");
    const visibleTitle = uniqueTitle("Casa precio visible");
    const hidden = await seedListing({ api, world, db }, "A", {
      title: hiddenTitle,
      priceAmount: 98_765_400, // USD 987.654
      priceVisible: false,
      isFeatured: true,
    });
    const visible = await seedListing({ api, world, db }, "A", {
      title: visibleTitle,
      priceAmount: 95_000_000, // USD 950.000
      isFeatured: true,
    });
    await invalidateSite(request, world, "A");

    // 1) Detalle del oculto: HTML, JSON-LD y metadata sin monto, sin moneda y sin Offer.
    const detailHtml = await (await request.get(detailUrl("A", hidden))).text();
    expect(detailHtml).not.toMatch(/987[.,]?654|98765400|98\.765\.400/);
    expect(detailHtml).toContain("Consultar precio");
    const ld = JSON.stringify(jsonLd(detailHtml));
    expect(ld).not.toMatch(/987654|98765400|"price"|"priceCurrency"|"Offer"|USD/);
    const metaValues = [
      ...detailHtml.matchAll(
        /<meta[^>]+(?:name|property)="(?:description|og:[a-z:]+|twitter:[a-z:]+)"[^>]*>/g,
      ),
    ]
      .map((m) => m[0])
      .join("\n");
    expect(metaValues).not.toMatch(/987[.,]?654|98765400|USD/);
    expect(detailHtml.match(/<title>[^<]*<\/title>/)?.[0] ?? "").not.toMatch(/987|USD/);

    // 2) Home (destacadas), listado y vista de mapa: la tarjeta del oculto no trae el monto; la del visible si.
    for (const url of [
      siteUrlOf("A"),
      `${siteUrlOf("A")}/propiedades`,
      `${siteUrlOf("A")}/propiedades?vista=mapa`,
    ]) {
      const html = await (await request.get(url)).text();
      expect(html, url).not.toMatch(/987[.,]?654|98765400|98\.765\.400/);
      // La home y el listado muestran la tarjeta ("Consultar precio"); la vista de mapa carga sus puntos diferidos.
      if (!url.includes("vista=mapa")) expect(html, url).toContain("Consultar precio");
    }
    const listado = await (await request.get(`${siteUrlOf("A")}/propiedades`)).text();
    expect(listado).toMatch(/950\.000/);

    // 3) Sitemap: sin precios (el sitemap no los lleva).
    expect(await (await request.get(`${siteUrlOf("A")}/sitemap.xml`)).text()).not.toMatch(
      /987654|98765400/,
    );

    // 4) JSON de la API (listado, mapa, detalle): el precio oculto es `{ visible: false }` y no hay monto en ninguna parte.
    const list = await publicCall(request, world, {
      path: "/listings",
      signWith: "A",
      declare: "A",
    });
    const item = dataOf<{ items: { id: string; price: Record<string, unknown> }[] }>(
      list,
    ).items.find((i) => i.id === hidden.listingId);
    expect(item?.price).toEqual({ visible: false });
    for (const path of ["/listings", "/listings/map", `/listings/es/${hidden.slug}`]) {
      const reply = await publicCall(request, world, { path, signWith: "A", declare: "A" });
      expect(reply.text, path).not.toMatch(/98765400/);
    }

    // 5) Fuera de los filtros por precio: aunque el monto (987.654) este DENTRO del rango, no aparece; el visible si.
    const inRange = await publicCall(request, world, {
      path: "/listings?currency=USD&priceMin=90000000&priceMax=100000000",
      signWith: "A",
      declare: "A",
    });
    expect(inRange.status).toBe(200);
    const ids = dataOf<{ items: { id: string }[] }>(inRange).items.map((i) => i.id);
    expect(ids).toContain(visible.listingId);
    expect(ids).not.toContain(hidden.listingId);
    // Un rango que SOLO contiene al oculto (98.000.000 a 99.000.000): no se puede deducir el monto por biseccion.
    const bisect = await publicCall(request, world, {
      path: "/listings?currency=USD&priceMin=98000000&priceMax=99000000",
      signWith: "A",
      declare: "A",
    });
    expect(dataOf<{ items: unknown[]; total: number }>(bisect).total).toBe(0);
    // En el sitio (URL del visitante, en unidades enteras): lo mismo.
    const page = await (
      await request.get(`${siteUrlOf("A")}/propiedades?moneda=usd&min=980000&max=990000`)
    ).text();
    expect(page).not.toContain(hiddenTitle);
    expect(page).toContain("No encontramos propiedades");

    // 6) Fuera del orden por precio: ni ascendente ni descendente lo incluyen.
    for (const sort of ["price_asc", "price_desc"]) {
      const sorted = await publicCall(request, world, {
        path: `/listings?currency=USD&sort=${sort}&pageSize=100`,
        signWith: "A",
        declare: "A",
      });
      const sortedIds = dataOf<{ items: { id: string }[] }>(sorted).items.map((i) => i.id);
      expect(sortedIds, sort).toContain(visible.listingId);
      expect(sortedIds, sort).not.toContain(hidden.listingId);
    }
    for (const orden of ["precio-asc", "precio-desc"]) {
      const html = await (
        await request.get(`${siteUrlOf("A")}/propiedades?moneda=usd&orden=${orden}`)
      ).text();
      expect(html, orden).not.toContain(hiddenTitle);
    }
  });
});

test.describe("E2E-02 · privacidad · sin datos del agente", () => {
  test("una publicacion asignada a un agente no muestra su nombre, email ni id en el sitio ni en el JSON publico", async ({
    api,
    world,
    db,
    request,
  }) => {
    const agent = world.tenants.A.agent!;
    const owner = world.tenants.A.owner;
    const listing: SeededListing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa con agente asignado"),
      isFeatured: true,
      agentId: agent.id,
    });
    await invalidateSite(request, world, "A");
    const assigned = await db.one<{ agentId: string | null }>(
      `SELECT "agentId" FROM "Listing" WHERE "id" = $1`,
      [listing.listingId],
    );
    expect(assigned.agentId, "la publicacion tiene agente asignado (el control no es vacuo)").toBe(
      agent.id,
    );

    const forbidden = [
      agent.email,
      owner.email,
      agent.id,
      "Agente Alfa",
      "agent alfa",
      "owner alfa",
    ];
    const urls = [
      siteUrlOf("A"),
      `${siteUrlOf("A")}/propiedades`,
      `${siteUrlOf("A")}/propiedades?vista=mapa`,
      detailUrl("A", listing),
      `${siteUrlOf("A")}/sitemap.xml`,
    ];
    for (const url of urls) {
      const html = (await (await request.get(url)).text()).toLowerCase();
      for (const secret of forbidden) {
        expect(html, `${url} no debe traer ${secret}`).not.toContain(secret.toLowerCase());
      }
    }
    for (const path of [
      "/site",
      "/listings",
      "/listings/map",
      "/sitemap",
      `/listings/es/${listing.slug}`,
    ]) {
      const reply = await publicCall(request, world, { path, signWith: "A", declare: "A" });
      const text = reply.text.toLowerCase();
      for (const secret of forbidden) {
        expect(text, `${path} no debe traer ${secret}`).not.toContain(secret.toLowerCase());
      }
      expect(reply.text, path).not.toMatch(/"agent|"user(id)?"|"propertyId"|"tenantId"/i);
    }
  });
});
