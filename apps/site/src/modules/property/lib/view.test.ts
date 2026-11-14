import { describe, expect, it } from "vitest";
import { makeListingDetail } from "@/test-utils/listing-dto";
import { detailMapPoint, locationLabel, telHref, toMapPoint, whatsappHref } from "./view";

describe("detailMapPoint (D9: ubicacion aproximada = circulo, nunca pin)", () => {
  it("aproximada: circulo de 300 m con el centro que dio la API", () => {
    const point = detailMapPoint(makeListingDetail(), "USD 145.000", "es");
    expect(point).toMatchObject({
      precision: "approximate",
      radiusMeters: 300,
      lat: -32.0301,
      lng: -60.3077,
      href: "/venta/casa-3-dormitorios-con-pileta",
    });
  });

  it("exacta (showExactLocation): pin, sin radio", () => {
    const listing = makeListingDetail({
      location: {
        precision: "exact",
        locality: null,
        neighborhood: null,
        address: "San Martín 120",
        geo: { lat: -32.03, lng: -60.3 },
      },
    });
    expect(detailMapPoint(listing, "x", "es")).toMatchObject({
      precision: "exact",
      radiusMeters: null,
    });
  });

  it("sin coordenadas no hay mapa", () => {
    const listing = makeListingDetail({
      location: {
        precision: "approximate",
        locality: null,
        neighborhood: null,
        geo: null,
        radiusMeters: 300,
      },
    });
    expect(detailMapPoint(listing, "x", "es")).toBeNull();
  });

  it("el punto que llega al navegador no lleva direccion ni ids internos (ni siquiera el id de la publicacion)", () => {
    const point = detailMapPoint(makeListingDetail(), "x", "es");
    expect(Object.keys(point!).sort()).toEqual(
      ["href", "lat", "lng", "precision", "priceLabel", "radiusMeters", "title"].sort(),
    );
  });
});

describe("toMapPoint (listado)", () => {
  it("un punto aproximado de la API sigue siendo circulo", () => {
    const point = toMapPoint(
      {
        id: "5b7f1c2e-9a3d-4e8f-8c61-2d4a6b8c0e1f",
        operation: "rent",
        locale: "pt",
        slug: "casa-x",
        title: "Casa",
        price: { visible: false },
        thumbnail: null,
        geo: { precision: "approximate", lat: -32, lng: -60, radiusMeters: 300 },
      },
      "Consultar",
      "pt",
      "es",
    );
    expect(point).toMatchObject({
      precision: "approximate",
      radiusMeters: 300,
      href: "/pt/aluguel/casa-x",
    });
  });
});

describe("enlaces y textos", () => {
  it("localidad y barrio por nombre", () => {
    expect(
      locationLabel({
        locality: { name: "Crespo", slug: "crespo" },
        neighborhood: { name: "Centro", slug: "centro" },
      }),
    ).toBe("Crespo · Centro");
    expect(locationLabel({ locality: null, neighborhood: null })).toBe("");
  });

  it("WhatsApp con el mensaje codificado; telefono tal cual", () => {
    expect(whatsappHref("+5493434123456", "Hola & chau")).toBe(
      "https://wa.me/5493434123456?text=Hola%20%26%20chau",
    );
    expect(telHref("+5493434123456")).toBe("tel:+5493434123456");
  });
});
