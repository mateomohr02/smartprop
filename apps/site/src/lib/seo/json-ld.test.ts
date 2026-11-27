import { describe, expect, it } from "vitest";
import { makeListingDetail } from "@/test-utils/listing-dto";
import { makePostDetail } from "@/test-utils/post-dto";
import { makePublicSite } from "@/test-utils/site-dto";
import {
  buildListingJsonLd,
  listingMetaDescription,
  buildPostJsonLd,
  buildOrganizationJsonLd,
  minorToDecimal,
  plainSummary,
  serializeJsonLd,
} from "./json-ld";

describe("serializeJsonLd: no se puede salir de la etiqueta <script>", () => {
  it("escapa <, > y & (un </script> en un titulo no cierra la etiqueta)", () => {
    const text = serializeJsonLd({ name: "</script><script>alert(1)</script> & <!-- x -->" });
    expect(text).not.toContain("<");
    expect(text).not.toContain(">");
    expect(text).not.toContain("&");
    expect(text).toContain("\\u003c/script\\u003e");
  });

  it("escapa U+2028 y U+2029 (separadores de linea) y el JSON se recupera igual", () => {
    const original = { name: "a\u2028b\u2029c" };
    const text = serializeJsonLd(original);
    expect(text).not.toContain("\u2028");
    expect(text).not.toContain("\u2029");
    expect(text).toContain("\\u2028");
    expect(text).toContain("\\u2029");
    expect(JSON.parse(text)).toEqual(original);
  });

  it("sigue siendo JSON valido y recupera el texto original", () => {
    const original = { name: "a </script> b & c", n: 1 };
    expect(JSON.parse(serializeJsonLd(original))).toEqual(original);
  });
});

describe("minorToDecimal / plainSummary", () => {
  it("convierte la unidad minima sin float", () => {
    expect(minorToDecimal(14_500_000)).toBe("145000");
    expect(minorToDecimal(123_450_005)).toBe("1234500.05");
  });

  it("resume en una palabra completa y con puntos suspensivos", () => {
    expect(plainSummary("  corto \n texto ")).toBe("corto texto");
    const long = `${"palabra ".repeat(40)}final`;
    const summary = plainSummary(long, 60);
    expect(summary.length).toBeLessThanOrEqual(61);
    expect(summary.endsWith("…")).toBe(true);
  });
});

describe("listingMetaDescription (D46)", () => {
  it("meta/OG/Twitter: con descripcion vacia usa el titulo; con descripcion, el resumen", () => {
    expect(
      listingMetaDescription(makeListingDetail({ description: "   ", title: "Casa en Crespo" })),
    ).toBe("Casa en Crespo");
    expect(listingMetaDescription(makeListingDetail())).toBe(
      "Casa amplia en barrio tranquilo. Con pileta y quincho.",
    );
  });
});

describe("RealEstateListing", () => {
  const url = "https://inmo.example/venta/casa";

  it("con precio visible incluye el Offer con monto y moneda", () => {
    const ld = buildListingJsonLd({
      listing: makeListingDetail(),
      url,
      images: ["https://x/1.jpg"],
    }) as Record<string, unknown>;
    expect(ld["@type"]).toBe("RealEstateListing");
    expect(ld.offers).toMatchObject({
      "@type": "Offer",
      price: "145000",
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
    });
    expect(ld.image).toEqual(["https://x/1.jpg"]);
    expect(ld.inLanguage).toBe("es-AR");
  });

  it("D46: con descripcion vacia o de espacios usa el titulo", () => {
    for (const description of ["", "  \n "]) {
      const ld = buildListingJsonLd({
        listing: makeListingDetail({ description, title: "Casa 3 dormitorios con pileta" }),
        url,
        images: [],
      }) as Record<string, unknown>;
      expect(ld.description).toBe("Casa 3 dormitorios con pileta");
    }
  });

  it("con descripcion presente la usa tal cual (resumida)", () => {
    const ld = buildListingJsonLd({
      listing: makeListingDetail(),
      url,
      images: [],
    }) as Record<string, unknown>;
    expect(ld.description).toBe("Casa amplia en barrio tranquilo. Con pileta y quincho.");
  });

  it("con precio oculto NO hay Offer: ni monto ni moneda", () => {
    const ld = buildListingJsonLd({
      listing: makeListingDetail({ price: { visible: false } }),
      url,
      images: [],
    });
    expect(JSON.stringify(ld)).not.toContain("Offer");
    expect(JSON.stringify(ld)).not.toContain("USD");
  });

  it("ubicacion aproximada: ni direccion ni coordenadas", () => {
    const text = JSON.stringify(
      buildListingJsonLd({ listing: makeListingDetail(), url, images: [] }),
    );
    expect(text).not.toContain("streetAddress");
    expect(text).not.toContain("GeoCoordinates");
    expect(text).not.toContain("-32.0301");
    expect(text).toContain("Crespo");
  });

  it("ubicacion exacta: direccion y coordenadas", () => {
    const listing = makeListingDetail({
      location: {
        precision: "exact",
        locality: { name: "Crespo", slug: "crespo" },
        neighborhood: null,
        address: "San Martín 120",
        geo: { lat: -32.0301, lng: -60.3077 },
      },
    });
    const text = JSON.stringify(buildListingJsonLd({ listing, url, images: [] }));
    expect(text).toContain("San Martín 120");
    expect(text).toContain("GeoCoordinates");
  });
});

describe("Organization", () => {
  it("usa los datos de contacto del sitio (sin agente)", () => {
    const site = makePublicSite({
      contact: {
        phone: "+5493434123456",
        address: "Calle 1",
        social: { instagram: "https://instagram.com/inmo" },
      },
    });
    const ld = buildOrganizationJsonLd(
      site,
      "https://inmo.example/",
      "https://res.cloudinary.com/d/image/upload/a/logo",
    ) as Record<string, unknown>;
    expect(ld["@type"]).toBe("Organization");
    expect(ld.name).toBe("Ejemplo S.R.L.");
    expect(ld.alternateName).toBe("Inmobiliaria Ejemplo");
    expect(ld.telephone).toBe("+5493434123456");
    expect(ld.sameAs).toEqual(["https://instagram.com/inmo"]);
    expect(ld.logo).toContain("logo");
  });
});

describe("Article (nota del blog)", () => {
  const url = "https://inmo.example/blog/como-calcular-el-valor-de-tu-casa";

  it("autor y editor son la inmobiliaria; fechas, idioma e imagen de la nota", () => {
    const ld = buildPostJsonLd({
      post: makePostDetail(),
      url,
      imageUrl: "https://res.cloudinary.com/d/image/upload/portada",
      publisherName: "Inmobiliaria Ejemplo",
      logoUrl: "https://res.cloudinary.com/d/image/upload/logo",
    }) as Record<string, unknown>;
    expect(ld["@type"]).toBe("Article");
    expect(ld.headline).toBe("Cómo calcular el valor de tu casa en 2026");
    expect(ld.inLanguage).toBe("es-AR");
    expect(ld.datePublished).toBe("2026-11-12T15:00:00.000Z");
    expect(ld.dateModified).toBe("2026-11-13T10:00:00.000Z");
    expect(ld.image).toEqual(["https://res.cloudinary.com/d/image/upload/portada"]);
    expect(ld.author).toEqual({ "@type": "Organization", name: "Inmobiliaria Ejemplo" });
    expect(JSON.stringify(ld.publisher)).toContain("logo");
    expect(ld.mainEntityOfPage).toEqual({ "@type": "WebPage", "@id": url });
  });

  it("sin portada ni logo no declara image ni logo; el titulo se acota a 110 caracteres", () => {
    const ld = buildPostJsonLd({
      post: makePostDetail({ title: "T".repeat(150) }),
      url,
      imageUrl: null,
      publisherName: "Inmo",
      logoUrl: null,
    }) as Record<string, unknown>;
    expect(ld).not.toHaveProperty("image");
    expect(JSON.stringify(ld.publisher)).not.toContain("logo");
    expect((ld.headline as string).length).toBe(110);
  });

  it("un titulo hostil no sale de la etiqueta <script> al serializar", () => {
    const ld = buildPostJsonLd({
      post: makePostDetail({ title: "</script><script>alert(1)</script>" }),
      url,
      imageUrl: null,
      publisherName: "Inmo",
      logoUrl: null,
    });
    expect(serializeJsonLd(ld)).not.toContain("<");
  });
});
