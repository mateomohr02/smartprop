import { describe, expect, it } from "vitest";
import {
  getCoverMedia,
  listingDescriptionOrTitle,
  validatePublishable,
  type PublishableListing,
  type PublishableMedia,
  type PublishableProperty,
  type PublishableTenant,
} from "../index.js";

const ID = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";

const listing: PublishableListing = {
  priceAmount: 14_500_000,
  translations: [
    {
      locale: "es",
      title: "Casa 3 dormitorios con pileta",
      description: "Casa amplia de tres dormitorios con pileta y quincho en barrio tranquilo.",
    },
  ],
};
const property: PublishableProperty = {
  propertyTypeId: ID,
  localityId: ID,
  address: "San Martín 1",
};
const media: PublishableMedia[] = [
  { type: "image", position: 0, altByLocale: { es: "Frente de la casa" } },
  { type: "image", position: 1, altByLocale: null },
];
const tenant: PublishableTenant = { brokerLicense: "CUCICBA 1234" };

const codes = (
  l = listing,
  p = property,
  m: readonly PublishableMedia[] = media,
  t = tenant,
): string[] => validatePublishable(l, p, m, t).map((e) => e.code);

describe("validatePublishable (L02: Publicar valida campos obligatorios)", () => {
  it("caso válido: sin errores", () => {
    expect(validatePublishable(listing, property, media, tenant)).toEqual([]);
  });

  it("matrícula del tenant: vacía, solo espacios o ausente", () => {
    for (const brokerLicense of [null, undefined, "", "   "]) {
      const errors = validatePublishable(listing, property, media, { brokerLicense });
      expect(errors).toEqual([
        {
          field: "tenant.brokerLicense",
          code: "LICENSE_REQUIRED",
          message: "Cargá la matrícula de la inmobiliaria para poder publicar",
        },
      ]);
    }
  });

  it("tipo de inmueble, dirección y localidad obligatorios", () => {
    expect(codes(listing, { ...property, propertyTypeId: null })).toEqual([
      "PROPERTY_TYPE_REQUIRED",
    ]);
    expect(codes(listing, { ...property, address: " " })).toEqual(["ADDRESS_REQUIRED"]);
    const noLocality = validatePublishable(
      listing,
      { ...property, localityId: undefined },
      media,
      tenant,
    );
    expect(noLocality).toEqual([
      {
        field: "property.localityId",
        code: "LOCALITY_REQUIRED",
        message: "Elegí la localidad del catálogo",
      },
    ]);
  });

  it("precio: ausente, cero, negativo, decimal y válido aunque no sea visible", () => {
    expect(codes({ ...listing, priceAmount: null })).toEqual(["PRICE_REQUIRED"]);
    expect(codes({ ...listing, priceAmount: undefined })).toEqual(["PRICE_REQUIRED"]);
    for (const priceAmount of [0, -5, 10.5]) {
      expect(codes({ ...listing, priceAmount })).toEqual(["PRICE_INVALID"]);
    }
    expect(codes({ ...listing, priceAmount: 1 })).toEqual([]);
  });

  it("título: ausente, vacío, corto y con la longitud mínima exacta", () => {
    const withTitle = (title: string | null) => ({
      ...listing,
      translations: [{ ...listing.translations[0]!, title }],
    });
    expect(codes(withTitle(null))).toEqual(["TITLE_REQUIRED"]);
    expect(codes(withTitle("  "))).toEqual(["TITLE_REQUIRED"]);
    expect(codes(withTitle("Casa"))).toEqual(["TITLE_TOO_SHORT"]);
    expect(codes(withTitle("a".repeat(10)))).toEqual([]);
    expect(codes(withTitle("a".repeat(9)))).toEqual(["TITLE_TOO_SHORT"]);
  });

  it("descripción opcional (D46): vacía, ausente, corta o larga no bloquean", () => {
    const withDesc = (description: string | null | undefined) => ({
      ...listing,
      translations: [{ ...listing.translations[0]!, description }],
    });
    for (const d of ["", "   ", null, undefined, "Linda casa.", "a".repeat(49), "a".repeat(50)]) {
      expect(codes(withDesc(d))).toEqual([]);
    }
  });

  it("sigue fallando sin título aunque haya descripción", () => {
    const noTitle = {
      ...listing,
      translations: [{ ...listing.translations[0]!, title: "" }],
    };
    expect(codes(noTitle)).toEqual(["TITLE_REQUIRED"]);
  });

  it("sin traducción en el idioma por defecto: falta el título en es (la descripción ya no)", () => {
    const onlyPt: PublishableListing = {
      ...listing,
      translations: [{ locale: "pt", title: "Casa com piscina", description: "x".repeat(60) }],
    };
    const errors = validatePublishable(onlyPt, property, media, tenant);
    expect(errors.map((e) => [e.field, e.code])).toEqual([
      ["listing.translations.es.title", "TITLE_REQUIRED"],
    ]);
  });

  it("el idioma por defecto del tenant manda cuando no es es", () => {
    const pt: PublishableListing = {
      ...listing,
      translations: [{ locale: "pt", title: "Casa com piscina", description: "x".repeat(60) }],
    };
    const ptMedia: PublishableMedia[] = [
      { type: "image", position: 0, altByLocale: { pt: "Frente" } },
    ];
    expect(validatePublishable(pt, property, ptMedia, { ...tenant, defaultLocale: "pt" })).toEqual(
      [],
    );
  });

  it("traducción aprobada en otro idioma: solo exige título (D46); en borrador no bloquea", () => {
    const withoutDescription: PublishableListing = {
      ...listing,
      translations: [
        ...listing.translations,
        { locale: "en", title: "House", description: "", status: "approved" },
      ],
    };
    expect(validatePublishable(withoutDescription, property, media, tenant)).toEqual([]);
    const approved: PublishableListing = {
      ...listing,
      translations: [
        ...listing.translations,
        { locale: "en", title: " ", description: "A fine house by the lake.", status: "approved" },
      ],
    };
    expect(validatePublishable(approved, property, media, tenant)).toEqual([
      {
        field: "listing.translations.en",
        code: "TRANSLATION_INCOMPLETE",
        message: "La traducción aprobada (en) necesita título",
      },
    ]);
    const draft: PublishableListing = {
      ...listing,
      translations: [
        ...listing.translations,
        { locale: "en", title: "", description: "", status: "draft" },
      ],
    };
    expect(validatePublishable(draft, property, media, tenant)).toEqual([]);
  });

  it("medios: sin imágenes, solo plano o video, y sin lista", () => {
    expect(codes(listing, property, [])).toEqual(["IMAGE_REQUIRED"]);
    expect(
      codes(listing, property, [{ type: "floorplan", position: 0, altByLocale: { es: "Plano" } }]),
    ).toEqual(["IMAGE_REQUIRED"]);
    expect(codes(listing, property, [{ type: "video", position: 0, altByLocale: null }])).toEqual([
      "IMAGE_REQUIRED",
    ]);
  });

  it("portada sin texto alternativo en el idioma por defecto", () => {
    const errors = validatePublishable(
      listing,
      property,
      [{ type: "image", position: 0, altByLocale: { pt: "Frente" } }],
      tenant,
    );
    expect(errors).toEqual([
      {
        field: "media.cover.altByLocale.es",
        code: "COVER_ALT_REQUIRED",
        message: "La foto de portada necesita texto alternativo",
      },
    ]);
    expect(
      codes(listing, property, [{ type: "image", position: 0, altByLocale: { es: "  " } }]),
    ).toEqual(["COVER_ALT_REQUIRED"]);
    expect(codes(listing, property, [{ type: "image", position: 0, altByLocale: null }])).toEqual([
      "COVER_ALT_REQUIRED",
    ]);
  });

  it("la portada es la primera imagen por posición, no por orden de la lista", () => {
    const shuffled: PublishableMedia[] = [
      { type: "image", position: 2, altByLocale: { es: "Dormitorio" } },
      { type: "video", position: 0, altByLocale: null },
      { type: "image", position: 1, altByLocale: null },
    ];
    expect(getCoverMedia(shuffled)?.position).toBe(1);
    expect(codes(listing, property, shuffled)).toEqual(["COVER_ALT_REQUIRED"]);
    expect(getCoverMedia([])).toBeUndefined();
  });

  it("acumula todos los errores de una publicación vacía, en orden estable", () => {
    const errors = validatePublishable(
      { priceAmount: null, translations: [] },
      { propertyTypeId: null, localityId: null, address: null },
      [],
      { brokerLicense: null },
    );
    expect(errors.map((e) => e.code)).toEqual([
      "LICENSE_REQUIRED",
      "PROPERTY_TYPE_REQUIRED",
      "ADDRESS_REQUIRED",
      "LOCALITY_REQUIRED",
      "PRICE_REQUIRED",
      "TITLE_REQUIRED",
      "IMAGE_REQUIRED",
    ]);
  });
});

describe("listingDescriptionOrTitle (D46)", () => {
  it("devuelve la descripción recortada si no está vacía", () => {
    expect(
      listingDescriptionOrTitle({
        title: "Casa con pileta",
        description: "  Amplia y luminosa.  ",
      }),
    ).toBe("Amplia y luminosa.");
  });
  it("si la descripción falta o está en blanco, devuelve el título recortado", () => {
    for (const description of [undefined, null, "", "  \t "]) {
      expect(listingDescriptionOrTitle({ title: "  Casa con pileta ", description })).toBe(
        "Casa con pileta",
      );
    }
  });
  it("sin descripción ni título devuelve cadena vacía", () => {
    expect(listingDescriptionOrTitle({})).toBe("");
    expect(listingDescriptionOrTitle({ title: null, description: " " })).toBe("");
  });
});
