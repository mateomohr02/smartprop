import { MediaSignResponseDtoSchema, type MediaSignResponseDto } from "@smartprop/shared";
import { expect } from "../fixtures";
import { URLS } from "../environment";
import { envelope, type Api, type ApiResult } from "./api";
import { findLocality } from "./catalog";
import type { TestDb } from "./db";

/**
 * Ayudas de E2E-02/02b/08 (inventario, L02, L08) por la API real: alta de inmueble y publicacion, subida de
 * fotos al Cloudinary FALSO del servidor de fakes (firma, carpeta y formatos validados por HTTP), transiciones
 * y huellas de un tenant. Todo con sesiones reales (`loginAs`); los datos se leen de la base como `migrator`.
 */

/** Matricula del corredor: sin ella `validatePublishable` rechaza con `LICENSE_REQUIRED`. */
export const LICENSE = "CPI E2E 1234";

/** PNG de 1x1 px (bytes magicos reales: el fake deduce el formato del contenido, como Cloudinary). */
export const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export const SLUGS = { house: "casa" } as const;

export async function setLicense(db: TestDb, tenantId: string): Promise<void> {
  await db.exec(`UPDATE "Tenant" SET "brokerLicense" = $2 WHERE "id" = $1`, [tenantId, LICENSE]);
}

export async function propertyTypeId(api: Api, token: string, slug = "casa"): Promise<string> {
  const result = await api.get("/api/v1/catalog/property-types", { token });
  expect(result.status).toBe(200);
  const types = envelope(result).data as { id: string; slug: string }[];
  return types.find((type) => type.slug === slug)!.id;
}

export async function crespoId(api: Api, token: string): Promise<string> {
  return (await findLocality(api, token, "Crespo", "Entre Ríos")).id;
}

export interface Draft {
  readonly propertyId: string;
  readonly listingId: string;
  readonly title: string;
}

export interface DraftOptions {
  title?: string;
  priceAmount?: number | null;
  description?: string;
  operation?: "sale" | "rent";
  localityId?: string | null;
  neighborhoodId?: string | null;
  address?: string;
  /** Slug del tipo de inmueble del catalogo (por defecto `casa`). */
  propertyTypeSlug?: string;
  priceVisible?: boolean;
  isFeatured?: boolean;
  /** Coordenadas del pin (Argentina). Sin `showExactLocation` el sitio las muestra como circulo aproximado. */
  geo?: { lat: number; lng: number };
  showExactLocation?: boolean;
  bedrooms?: number;
  /** Agente asignado a la publicacion (el sitio publico NO debe mostrarlo). */
  agentId?: string;
}

const uniq = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Inmueble + borrador de publicacion (como lo hace el panel en los pasos 1 y 2). */
export async function createDraft(
  api: Api,
  token: string,
  options: DraftOptions = {},
): Promise<Draft> {
  const title = options.title ?? `Casa E2E ${uniq()} con quincho`;
  const property = await api.post("/api/v1/properties", {
    token,
    data: {
      propertyTypeId: await propertyTypeId(api, token, options.propertyTypeSlug),
      localityId:
        options.localityId === undefined ? await crespoId(api, token) : options.localityId,
      ...(options.neighborhoodId ? { neighborhoodId: options.neighborhoodId } : {}),
      address: options.address ?? "San Martín 120",
      coveredM2: 80,
      ...(options.geo ? { geo: options.geo } : {}),
      ...(options.showExactLocation !== undefined
        ? { showExactLocation: options.showExactLocation }
        : {}),
      ...(options.bedrooms !== undefined ? { bedrooms: options.bedrooms } : {}),
    },
  });
  expect(property.status, JSON.stringify(property.body)).toBe(201);
  const propertyId = (envelope(property).data as { id: string }).id;
  const listing = await api.post("/api/v1/listings", {
    token,
    data: {
      propertyId,
      operation: options.operation ?? "sale",
      priceCurrency: "USD",
      ...(options.priceAmount === null ? {} : { priceAmount: options.priceAmount ?? 14_500_000 }),
      ...(options.priceVisible !== undefined ? { priceVisible: options.priceVisible } : {}),
      ...(options.isFeatured !== undefined ? { isFeatured: options.isFeatured } : {}),
      ...(options.agentId ? { agentId: options.agentId } : {}),
      translations: [
        {
          locale: "es",
          title,
          description:
            options.description ??
            "Casa amplia en barrio tranquilo, con pileta, quincho y cochera para dos autos.",
        },
      ],
    },
  });
  expect(listing.status, JSON.stringify(listing.body)).toBe(201);
  return { propertyId, listingId: (envelope(listing).data as { id: string }).id, title };
}

/** Sube un archivo al Cloudinary falso con EXACTAMENTE lo que firmo la API (como el navegador). */
export async function uploadToFake(
  signed: MediaSignResponseDto,
  file: { bytes: Buffer; type: string },
  overrides: Record<string, string> = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(file.bytes)], { type: file.type }), "upload");
  form.set("api_key", signed.apiKey);
  form.set("timestamp", String(signed.timestamp));
  form.set("signature", signed.signature);
  form.set("folder", signed.folder);
  if (signed.allowedFormats !== undefined) form.set("allowed_formats", signed.allowedFormats);
  for (const [key, value] of Object.entries(overrides)) form.set(key, value);
  const response = await fetch(
    `${URLS.fakes}/cloudinary/v1_1/${encodeURIComponent(signed.cloudName)}/${signed.resourceType}/upload`,
    { method: "POST", body: form },
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

export async function signPhoto(
  api: Api,
  token: string,
  propertyId: string,
): Promise<MediaSignResponseDto> {
  const result = await api.post(`/api/v1/properties/${propertyId}/media/sign`, {
    token,
    data: { type: "image", contentType: "image/png", sizeBytes: PNG_1X1.length },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return MediaSignResponseDtoSchema.parse(envelope(result).data);
}

/** Firma, sube al fake y registra una foto. Devuelve el id del medio. */
export async function addPhoto(
  api: Api,
  token: string,
  propertyId: string,
  alt?: string,
): Promise<{ mediaId: string; cloudinaryId: string }> {
  const signed = await signPhoto(api, token, propertyId);
  const uploaded = await uploadToFake(signed, { bytes: PNG_1X1, type: "image/png" });
  expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(200);
  const cloudinaryId = String(uploaded.body.public_id);
  const registered = await api.post(`/api/v1/properties/${propertyId}/media`, {
    token,
    data: { type: "image", cloudinaryId, ...(alt ? { altByLocale: { es: alt } } : {}) },
  });
  expect(registered.status, JSON.stringify(registered.body)).toBe(201);
  return { mediaId: (envelope(registered).data as { id: string }).id, cloudinaryId };
}

/** Borrador + foto de portada con texto alternativo: listo para publicar (el tenant debe tener matricula). */
export async function createPublishable(
  api: Api,
  token: string,
  options: DraftOptions = {},
): Promise<Draft> {
  const draft = await createDraft(api, token, options);
  await addPhoto(api, token, draft.propertyId, "Frente de la casa");
  return draft;
}

export function transition(
  api: Api,
  token: string,
  listingId: string,
  data: { to: "published" | "paused" | "closed"; reason?: "sold" | "rented" },
): Promise<ApiResult> {
  return api.post(`/api/v1/listings/${listingId}/transition`, { token, data });
}

export const statusOf = async (db: TestDb, listingId: string): Promise<string> =>
  (await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [listingId]))
    .status;

export const historyOf = async (
  db: TestDb,
  listingId: string,
): Promise<[string | null, string, string | null][]> =>
  (
    await db.rows<{ fromStatus: string | null; toStatus: string; closedReason: string | null }>(
      `SELECT "fromStatus","toStatus","closedReason" FROM "ListingStatusHistory"
       WHERE "listingId" = $1 ORDER BY "createdAt", "id"`,
      [listingId],
    )
  ).map((row) => [row.fromStatus, row.toStatus, row.closedReason]);

/** Trabajos `revalidate` de un inmueble (solo ids y la etiqueta del evento). */
export const revalidateJobs = (db: TestDb, propertyId: string) =>
  db.rows<{
    id: string;
    tenantId: string;
    status: string;
    attempts: number;
    lastError: string | null;
    idempotencyKey: string;
    payload: { propertyId: string; listingId?: string; event: string };
  }>(
    `SELECT "id","tenantId","status","attempts","lastError","idempotencyKey","payload" FROM "OutboxJob"
     WHERE "type" = 'revalidate' AND "payload"->>'propertyId' = $1 ORDER BY "createdAt","id"`,
    [propertyId],
  );

/**
 * Huella de lo que un tenant tiene sobre ESTOS inmuebles (los que la prueba sembro): filas de inmueble,
 * publicacion, traducciones, historial, medios y sus trabajos del outbox. Acotada a los inmuebles de la prueba
 * para que otra prueba que escriba en B, en paralelo, no la mueva.
 */
export async function inventoryFingerprint(
  db: TestDb,
  tenantId: string,
  propertyIds: readonly string[],
): Promise<string> {
  const parts: unknown[] = [];
  const queries: [string, string][] = [
    ["Property", `t."id" = ANY($2::uuid[])`],
    ["Listing", `t."propertyId" = ANY($2::uuid[])`],
    ["PropertyMedia", `t."propertyId" = ANY($2::uuid[])`],
    ["PropertyRoom", `t."propertyId" = ANY($2::uuid[])`],
    ["PropertyAmenity", `t."propertyId" = ANY($2::uuid[])`],
    [
      "ListingTranslation",
      `t."listingId" IN (SELECT "id" FROM "Listing" WHERE "propertyId" = ANY($2::uuid[]))`,
    ],
    [
      "ListingStatusHistory",
      `t."listingId" IN (SELECT "id" FROM "Listing" WHERE "propertyId" = ANY($2::uuid[]))`,
    ],
    ["OutboxJob", `t."payload"->>'propertyId' = ANY($2::text[])`],
  ];
  for (const [table, where] of queries) {
    parts.push(
      await db.rows(
        `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb) AS rows
         FROM "${table}" t WHERE t."tenantId" = $1 AND ${where}`,
        [tenantId, propertyIds as string[]],
      ),
    );
  }
  return JSON.stringify(parts);
}

/** Publica un borrador ya completo (fotos, matricula...) y exige el 200. */
export async function publish(api: Api, token: string, listingId: string): Promise<void> {
  const result = await transition(api, token, listingId, { to: "published" });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}
