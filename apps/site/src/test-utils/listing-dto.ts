import {
  PublicListingCardDtoSchema,
  PublicListingDetailDtoSchema,
  type PublicListingCardDto,
  type PublicListingDetailDto,
} from "@smartprop/shared/site";

const ID = "5b7f1c2e-9a3d-4e8f-8c61-2d4a6b8c0e1f";

/**
 * Detalle publico valido para pruebas (ficticio). Se valida con el schema de `shared`: si el contrato cambia, falla
 * aca. Los overrides se mezclan en el primer nivel.
 */
export function makeListingDetail(overrides: Record<string, unknown> = {}): PublicListingDetailDto {
  return PublicListingDetailDtoSchema.parse({
    id: ID,
    operation: "sale",
    locale: "es",
    slug: "casa-3-dormitorios-con-pileta",
    title: "Casa 3 dormitorios con pileta",
    description: "Casa amplia en barrio tranquilo.\n\nCon pileta y quincho.",
    price: { visible: true, amount: 14_500_000, currency: "USD" },
    expensesAmountArs: null,
    propertyType: { name: "Casa", slug: "casa" },
    location: {
      precision: "approximate",
      locality: { name: "Crespo", slug: "crespo" },
      neighborhood: { name: "Centro", slug: "centro" },
      geo: { lat: -32.0301, lng: -60.3077 },
      radiusMeters: 300,
    },
    coveredM2: 180,
    totalM2: 400,
    rooms: 5,
    bedrooms: 3,
    bathrooms: 2,
    ageYears: 10,
    condition: "good",
    amenities: [{ name: "Pileta", slug: "pileta" }],
    roomDetails: [{ name: "Dormitorio", slug: "dormitorio", quantity: 3 }],
    media: [
      { type: "image", cloudinaryId: "tenant-x/frente", alt: "Frente de la casa", position: 0 },
      { type: "image", cloudinaryId: "tenant-x/patio", alt: null, position: 1 },
    ],
    alternates: [{ locale: "es", slug: "casa-3-dormitorios-con-pileta" }],
    isFeatured: false,
    publishedAt: "2026-11-01T12:00:00.000Z",
    updatedAt: "2026-11-10T12:00:00.000Z",
    ...overrides,
  });
}

/** Tarjeta del listado a partir de un detalle (misma publicacion). */
export function toCard(detail: PublicListingDetailDto): PublicListingCardDto {
  return PublicListingCardDtoSchema.parse({
    id: detail.id,
    operation: detail.operation,
    locale: detail.locale,
    slug: detail.slug,
    title: detail.title,
    price: detail.price,
    propertyType: detail.propertyType,
    expensesAmountArs: detail.expensesAmountArs,
    financingAvailable: detail.financingAvailable,
    location: { locality: detail.location.locality, neighborhood: detail.location.neighborhood },
    coveredM2: detail.coveredM2,
    totalM2: detail.totalM2,
    rooms: detail.rooms,
    bedrooms: detail.bedrooms,
    bathrooms: detail.bathrooms,
    cover: detail.media[0] ?? null,
    isFeatured: detail.isFeatured,
  });
}
