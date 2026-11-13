import { describe, expect, it } from "vitest";
import {
  CreateListingSchema,
  CreatePropertySchema,
  DuplicatePropertySchema,
  GeoPointSchema,
  ListingListQuerySchema,
  MediaOrderSchema,
  MediaRegisterSchema,
  MediaSignRequestSchema,
  PropertyListQuerySchema,
  UpdateListingSchema,
  UpdateMediaSchema,
  UpdatePropertySchema,
  ListingLocaleSchema,
  ListingOperationSchema,
  PriceCurrencySchema,
  PropertyConditionSchema,
  MediaTypeSchema,
  TranslationStatusSchema,
  ListingSlugSchema,
  slugifyTitle,
  CLOUDINARY_ROOT_FOLDER,
  CLOUDINARY_ID_REGEX,
} from "../index.js";

describe("CLOUDINARY_ROOT_FOLDER", () => {
  it("es `smartprop` y un id armado con la convención cumple el formato del contrato", () => {
    expect(CLOUDINARY_ROOT_FOLDER).toBe("smartprop");
    const t = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";
    const p = "4a3c9d2f-6e5b-4c7f-8b8d-2e3f4a5b6c7d";
    expect(CLOUDINARY_ID_REGEX.test(`${CLOUDINARY_ROOT_FOLDER}/${t}/properties/${p}/foto_1`)).toBe(
      true,
    );
  });
});

const ID = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";
const ID2 = "4a3c9d2f-6e5b-4c7f-8b8d-2e3f4a5b6c7d";

function messages(r: { success: boolean; error?: { issues: { message: string }[] } }): string[] {
  return r.error?.issues.map((i) => i.message) ?? [];
}

const property = {
  propertyTypeId: ID,
  localityId: ID2,
  address: "San Martín 123",
  geo: { lat: -32.03, lng: -60.31 },
  coveredM2: 180,
  totalM2: 400,
  bedrooms: 3,
  bathrooms: 2,
};

describe("enums de inventario", () => {
  it("aceptan sus valores y rechazan otros", () => {
    expect(ListingLocaleSchema.safeParse("pt").success).toBe(true);
    expect(ListingLocaleSchema.safeParse("fr").success).toBe(false);
    expect(ListingOperationSchema.safeParse("temporary").success).toBe(true);
    expect(ListingOperationSchema.safeParse("swap").success).toBe(false);
    expect(PriceCurrencySchema.safeParse("BRL").success).toBe(true);
    expect(PriceCurrencySchema.safeParse("GBP").success).toBe(false);
    expect(PropertyConditionSchema.safeParse("to_renovate").success).toBe(true);
    expect(PropertyConditionSchema.safeParse("ruin").success).toBe(false);
    expect(MediaTypeSchema.safeParse("floorplan").success).toBe(true);
    expect(MediaTypeSchema.safeParse("audio").success).toBe(false);
    expect(TranslationStatusSchema.safeParse("approved").success).toBe(true);
    expect(TranslationStatusSchema.safeParse("auto").success).toBe(false);
  });
});

describe("slugifyTitle y ListingSlugSchema", () => {
  it("genera el slug sin acentos ni símbolos", () => {
    expect(slugifyTitle("Casa 3 dormitorios con pileta")).toBe("casa-3-dormitorios-con-pileta");
    expect(slugifyTitle("  ¡Cañón Ñandú — 2° piso!  ")).toBe("canon-nandu-2-piso");
  });

  it("título sin letras ni números da slug vacío y el largo se acota sin guion final", () => {
    expect(slugifyTitle("¡¡¡ ---")).toBe("");
    const long = slugifyTitle(`${"a".repeat(119)} bbb`);
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("-")).toBe(false);
  });

  it("el schema acepta un slug válido y rechaza vacío, mayúsculas y espacios", () => {
    expect(ListingSlugSchema.safeParse("casa-3-dorm").success).toBe(true);
    expect(ListingSlugSchema.safeParse("").success).toBe(false);
    expect(ListingSlugSchema.safeParse("Casa").success).toBe(false);
    expect(ListingSlugSchema.safeParse("casa nueva").success).toBe(false);
    expect(ListingSlugSchema.safeParse("-casa").success).toBe(false);
  });
});

describe("GeoPointSchema: dentro de Argentina", () => {
  it("válido: Crespo, Entre Ríos y los extremos", () => {
    expect(GeoPointSchema.safeParse({ lat: -32.03, lng: -60.31 }).success).toBe(true);
    expect(GeoPointSchema.safeParse({ lat: -55.1, lng: -73.6 }).success).toBe(true);
    expect(GeoPointSchema.safeParse({ lat: -21.7, lng: -53.6 }).success).toBe(true);
  });

  it("inválido: Lima, São Paulo, hemisferio norte y fuera de rango", () => {
    // Es un rectángulo: puntos de países vecinos dentro de él (p. ej. Montevideo) los afina la API con el catálogo.
    const r = GeoPointSchema.safeParse({ lat: -12.04, lng: -77.03 });
    expect(GeoPointSchema.safeParse({ lat: -23.55, lng: -46.63 }).success).toBe(false);
    expect(r.success).toBe(false);
    expect(messages(r)).toContain("La ubicación debe estar dentro de Argentina");
    expect(GeoPointSchema.safeParse({ lat: 40.4, lng: -3.7 }).success).toBe(false);
    expect(GeoPointSchema.safeParse({ lat: -55.2, lng: -60 }).success).toBe(false);
    expect(GeoPointSchema.safeParse({ lat: -32, lng: "x" }).success).toBe(false);
  });
});

describe("CreatePropertySchema / UpdatePropertySchema", () => {
  it("válido: completo, y mínimo con valores por defecto", () => {
    const full = CreatePropertySchema.safeParse({
      ...property,
      neighborhoodId: ID,
      showExactLocation: true,
      rooms: 5,
      ageYears: 0,
      condition: "new",
      amenityIds: [ID, ID2],
      roomDetails: [{ roomTypeId: ID, quantity: 2 }],
    });
    expect(full.success).toBe(true);
    const min = CreatePropertySchema.parse({ propertyTypeId: ID, address: "Calle 1" });
    expect(min.showExactLocation).toBe(false);
    expect(min.amenityIds).toEqual([]);
    expect(min.roomDetails).toEqual([]);
  });

  it("válido: coveredM2 igual a totalM2 y el update acepta el mismo cuerpo", () => {
    expect(CreatePropertySchema.safeParse({ ...property, coveredM2: 400 }).success).toBe(true);
    expect(UpdatePropertySchema.safeParse(property).success).toBe(true);
  });

  it("inválido: coveredM2 mayor que totalM2", () => {
    for (const schema of [CreatePropertySchema, UpdatePropertySchema]) {
      const r = schema.safeParse({ ...property, coveredM2: 401 });
      expect(r.success).toBe(false);
      expect(messages(r)).toContain("La superficie cubierta no puede superar la total");
    }
  });

  it("inválido: superficies en 0, negativas o con decimales", () => {
    expect(CreatePropertySchema.safeParse({ ...property, coveredM2: 0 }).success).toBe(false);
    expect(CreatePropertySchema.safeParse({ ...property, totalM2: -5 }).success).toBe(false);
    expect(CreatePropertySchema.safeParse({ ...property, totalM2: 10.5 }).success).toBe(false);
  });

  it("inválido: dirección vacía o ausente (obligatoria)", () => {
    expect(CreatePropertySchema.safeParse({ ...property, address: "   " }).success).toBe(false);
    const { address: _address, ...sinDireccion } = property;
    const r = CreatePropertySchema.safeParse(sinDireccion);
    expect(r.success).toBe(false);
    expect(messages(r)).toContain("La dirección es obligatoria");
  });

  it("inválido: coordenadas fuera de Argentina", () => {
    const r = CreatePropertySchema.safeParse({ ...property, geo: { lat: 10, lng: 10 } });
    expect(r.success).toBe(false);
  });

  it("inválido: cantidades negativas, tipo no uuid, condición desconocida", () => {
    expect(CreatePropertySchema.safeParse({ ...property, bedrooms: -1 }).success).toBe(false);
    expect(CreatePropertySchema.safeParse({ ...property, propertyTypeId: "casa" }).success).toBe(
      false,
    );
    expect(CreatePropertySchema.safeParse({ ...property, condition: "ruin" }).success).toBe(false);
  });

  it("inválido: amenities y tipos de ambiente repetidos, cantidad 0", () => {
    expect(CreatePropertySchema.safeParse({ ...property, amenityIds: [ID, ID] }).success).toBe(
      false,
    );
    expect(
      CreatePropertySchema.safeParse({
        ...property,
        roomDetails: [
          { roomTypeId: ID, quantity: 1 },
          { roomTypeId: ID, quantity: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(
      CreatePropertySchema.safeParse({
        ...property,
        roomDetails: [{ roomTypeId: ID, quantity: 0 }],
      }).success,
    ).toBe(false);
  });

  it("no acepta ni conserva un tenantId del cliente", () => {
    const r = CreatePropertySchema.parse({ ...property, tenantId: ID });
    expect("tenantId" in r).toBe(false);
  });

  it("duplicar: valores por defecto y tipos", () => {
    expect(DuplicatePropertySchema.parse({})).toEqual({ copyMedia: false, includeListing: true });
    expect(DuplicatePropertySchema.safeParse({ copyMedia: "si" }).success).toBe(false);
  });
});

const listing = {
  propertyId: ID,
  operation: "sale",
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  translations: [
    { locale: "es", title: "Casa 3 dormitorios con pileta", description: "Hermosa casa." },
  ],
};

describe("CreateListingSchema / UpdateListingSchema", () => {
  it("válido: completo y con valores por defecto", () => {
    const r = CreateListingSchema.parse({
      ...listing,
      priceVisible: false,
      expensesAmountArs: 0,
      isFeatured: true,
      agentId: ID2,
      translations: [
        ...listing.translations,
        { locale: "pt", title: "Casa com piscina", description: "Linda casa.", status: "approved" },
      ],
    });
    expect(r.translations[0]?.status).toBe("draft");
    expect(r.translations[1]?.status).toBe("approved");
    const min = CreateListingSchema.parse(listing);
    expect(min.priceVisible).toBe(true);
    expect(min.isFeatured).toBe(false);
  });

  it("válido: borrador sin precio todavía (se exige al publicar)", () => {
    expect(CreateListingSchema.safeParse({ ...listing, priceAmount: null }).success).toBe(true);
    const { priceAmount: _p, ...sinPrecio } = listing;
    expect(CreateListingSchema.safeParse(sinPrecio).success).toBe(true);
  });

  it("inválido: precio 0, negativo, decimal o texto", () => {
    for (const priceAmount of [0, -1, 10.5, "100"]) {
      expect(CreateListingSchema.safeParse({ ...listing, priceAmount }).success).toBe(false);
    }
    expect(messages(CreateListingSchema.safeParse({ ...listing, priceAmount: 0 }))).toContain(
      "El precio debe ser mayor que 0",
    );
  });

  it("inválido: moneda u operación desconocidas", () => {
    expect(CreateListingSchema.safeParse({ ...listing, priceCurrency: "GBP" }).success).toBe(false);
    expect(CreateListingSchema.safeParse({ ...listing, operation: "swap" }).success).toBe(false);
  });

  it("inválido: expensas negativas o decimales", () => {
    expect(CreateListingSchema.safeParse({ ...listing, expensesAmountArs: -1 }).success).toBe(
      false,
    );
    expect(CreateListingSchema.safeParse({ ...listing, expensesAmountArs: 1.5 }).success).toBe(
      false,
    );
  });

  it("inválido: sin traducción en español o con idioma repetido o desconocido", () => {
    const sinEs = CreateListingSchema.safeParse({
      ...listing,
      translations: [{ locale: "en", title: "House", description: "" }],
    });
    expect(sinEs.success).toBe(false);
    expect(messages(sinEs)).toContain("Falta la traducción en español");
    expect(
      CreateListingSchema.safeParse({
        ...listing,
        translations: [...listing.translations, ...listing.translations],
      }).success,
    ).toBe(false);
    expect(
      CreateListingSchema.safeParse({
        ...listing,
        translations: [{ locale: "fr", title: "Maison", description: "" }],
      }).success,
    ).toBe(false);
    expect(CreateListingSchema.safeParse({ ...listing, translations: [] }).success).toBe(false);
  });

  it("inválido: título vacío, solo símbolos o demasiado largo", () => {
    const withTitle = (title: string) =>
      CreateListingSchema.safeParse({
        ...listing,
        translations: [{ locale: "es", title, description: "x" }],
      });
    expect(withTitle("   ").success).toBe(false);
    expect(messages(withTitle("   "))).toContain("El título no puede estar vacío");
    expect(messages(withTitle("¡¡¡ ---"))).toContain("El título debe incluir letras o números");
    expect(withTitle("a".repeat(151)).success).toBe(false);
  });

  it("no acepta slug ni status del cliente", () => {
    const r = CreateListingSchema.parse({
      ...listing,
      status: "published",
      translations: [{ ...listing.translations[0], slug: "hack" }],
    });
    expect("status" in r).toBe(false);
    expect("slug" in (r.translations[0] ?? {})).toBe(false);
  });

  it("el update no pide propiedad ni operación y no las conserva", () => {
    const r = UpdateListingSchema.parse({
      priceAmount: 100,
      priceCurrency: "ARS",
      propertyId: ID,
      operation: "rent",
    });
    expect("propertyId" in r).toBe(false);
    expect("operation" in r).toBe(false);
    expect(UpdateListingSchema.safeParse({ priceAmount: 0, priceCurrency: "ARS" }).success).toBe(
      false,
    );
  });
});

describe("medios", () => {
  it("firma válida: foto jpg y video mp4", () => {
    expect(
      MediaSignRequestSchema.safeParse({
        type: "image",
        contentType: "image/jpeg",
        sizeBytes: 5000,
      }).success,
    ).toBe(true);
    expect(
      MediaSignRequestSchema.safeParse({
        type: "video",
        contentType: "video/mp4",
        sizeBytes: 50 * 1024 * 1024,
      }).success,
    ).toBe(true);
  });

  it("firma inválida: formato que no corresponde, tamaño excedido, vacío o tipo no subible", () => {
    const mismatch = MediaSignRequestSchema.safeParse({
      type: "image",
      contentType: "video/mp4",
      sizeBytes: 100,
    });
    expect(messages(mismatch)).toContain("El formato del archivo no corresponde al tipo de medio");
    const big = MediaSignRequestSchema.safeParse({
      type: "image",
      contentType: "image/png",
      sizeBytes: 11 * 1024 * 1024,
    });
    expect(messages(big)).toContain("El archivo no puede superar los 10 MB");
    expect(
      MediaSignRequestSchema.safeParse({ type: "image", contentType: "image/png", sizeBytes: 0 })
        .success,
    ).toBe(false);
    expect(
      MediaSignRequestSchema.safeParse({ type: "image", contentType: "image/gif", sizeBytes: 5 })
        .success,
    ).toBe(false);
    expect(
      MediaSignRequestSchema.safeParse({ type: "tour", contentType: "image/png", sizeBytes: 5 })
        .success,
    ).toBe(false);
  });

  it("registro válido: id con carpeta y texto alternativo por idioma", () => {
    expect(
      MediaRegisterSchema.safeParse({
        type: "image",
        cloudinaryId: "tenants/abc/foto_1",
        altByLocale: { es: "Frente de la casa", pt: "Frente da casa" },
      }).success,
    ).toBe(true);
  });

  it("registro inválido: id sin carpeta, con caracteres peligrosos, alt vacío o idioma desconocido", () => {
    for (const cloudinaryId of ["foto", "../etc/passwd", "a/b c", "a/b?x=1", "a//b"]) {
      expect(MediaRegisterSchema.safeParse({ type: "image", cloudinaryId }).success).toBe(false);
    }
    expect(
      MediaRegisterSchema.safeParse({
        type: "image",
        cloudinaryId: "t/a",
        altByLocale: { es: "  " },
      }).success,
    ).toBe(false);
    expect(
      MediaRegisterSchema.safeParse({
        type: "image",
        cloudinaryId: "t/a",
        altByLocale: { fr: "Maison" },
      }).success,
    ).toBe(false);
  });

  it("alt: el update exige el objeto; orden: válido y repetidos o vacío inválidos", () => {
    expect(UpdateMediaSchema.safeParse({ altByLocale: { es: "Cocina" } }).success).toBe(true);
    expect(UpdateMediaSchema.safeParse({}).success).toBe(false);
    expect(MediaOrderSchema.safeParse({ mediaIds: [ID, ID2] }).success).toBe(true);
    expect(MediaOrderSchema.safeParse({ mediaIds: [ID, ID] }).success).toBe(false);
    expect(MediaOrderSchema.safeParse({ mediaIds: [] }).success).toBe(false);
    expect(MediaOrderSchema.safeParse({ mediaIds: ["x"] }).success).toBe(false);
  });
});

describe("consultas de listados", () => {
  it("válido: valores por defecto y filtros que llegan como texto", () => {
    const d = ListingListQuerySchema.parse({});
    expect(d).toMatchObject({ page: 1, pageSize: 20, order: "desc", sort: "updatedAt" });
    const r = ListingListQuerySchema.parse({
      page: "2",
      pageSize: "50",
      status: "paused",
      operation: "rent",
      propertyTypeId: ID,
      localityId: ID2,
      agentId: ID,
      q: "  pileta  ",
      sort: "price",
      order: "asc",
    });
    expect(r).toMatchObject({ page: 2, pageSize: 50, status: "paused", q: "pileta", order: "asc" });
    expect(ListingListQuerySchema.parse({ q: "   " }).q).toBeUndefined();
    expect(PropertyListQuerySchema.parse({ page: "3" }).page).toBe(3);
  });

  it("inválido: página 0, tamaño excesivo, estado u orden desconocidos, texto con control", () => {
    expect(ListingListQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(ListingListQuerySchema.safeParse({ pageSize: "101" }).success).toBe(false);
    expect(ListingListQuerySchema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(ListingListQuerySchema.safeParse({ sort: "views" }).success).toBe(false);
    expect(ListingListQuerySchema.safeParse({ order: "up" }).success).toBe(false);
    expect(ListingListQuerySchema.safeParse({ q: "a\u0000b" }).success).toBe(false);
    expect(ListingListQuerySchema.safeParse({ agentId: "yo" }).success).toBe(false);
    expect(PropertyListQuerySchema.safeParse({ sort: "price" }).success).toBe(false);
  });
});
