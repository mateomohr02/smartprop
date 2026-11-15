import { z } from "zod";
import { paginationShape } from "../common/pagination.schema.js";
import { CONTROL_CHARS } from "../common/text.schema.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import { SiteVersionStatusSchema } from "../enums/site-version-status.enum.js";
import { apiSuccessSchema, type FieldError } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import {
  CacheTagSchema,
  IdempotencyKeySchema,
  REVALIDATE_MAX_TAGS,
  buildSiteRevalidationTags,
} from "../site/revalidate.js";
import { PublicSiteDtoSchema } from "../site/public/site.dto.js";
import { TenantSiteSchema, type SiteConfigIssue } from "../site/tenant-site.schema.js";

/**
 * Editor de `TenantSite` del backoffice (UC-14, L07, D1.5 "Configuración", D1.7: solo el superadmin edita).
 * `TenantSite.draftConfig` es el borrador; al publicar se copia a `publishedConfig` y se guarda un snapshot
 * inmutable en `TenantSiteVersion` (permanente: ver diccionario). Rollback = publicar OTRA vez una versión
 * anterior: crea una versión NUEVA (`N+1`) copia de la elegida; el historial no se reescribe.
 *
 * Todas las operaciones son del superadmin, sobre las tablas que D20 le abre (`TenantSite` y sus versiones),
 * con el tenant en la RUTA (`/admin/tenants/:id/site/...`), nunca en el body. Ningún DTO lleva contactos,
 * leads ni datos personales: la configuración del sitio no los contiene (ver `TenantSiteSchema`).
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

export const MAX_SITE_VERSION = 100_000;
export const SiteVersionNumberSchema = z
  .number("La versión debe ser un número")
  .int("La versión debe ser un entero")
  .min(1, "La versión mínima es 1")
  .max(MAX_SITE_VERSION, "La versión no es válida");

/** Versión en la ruta (`/site/rollback/:version`): llega como texto. */
export const SiteVersionParamSchema = z.object({
  version: z.coerce
    .number("La versión debe ser un número")
    .int("La versión debe ser un entero")
    .min(1, "La versión mínima es 1")
    .max(MAX_SITE_VERSION, "La versión no es válida"),
});
export type SiteVersionParam = z.infer<typeof SiteVersionParamSchema>;

const NoteSchema = z
  .string("La nota debe ser texto")
  .trim()
  .min(1, "La nota no puede estar vacía")
  .max(200, "La nota no puede superar los 200 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "La nota contiene caracteres no permitidos");

/* ---------------------------------------------------------------------------------------------------------
 * Borrador.
 * ------------------------------------------------------------------------------------------------------- */

/** Problema de plan al guardar o publicar (L07 "secciones permitidas por el plan"): forma de `checkTenantSiteFeatures`. */
export const SiteConfigIssueSchema = z.object({
  field: z.string(),
  code: z.literal("FEATURE_NOT_AVAILABLE"),
  message: z.string(),
});

/** `SiteConfigIssue[]` -> errores de campo del sobre de error (422 al guardar o publicar). */
export function siteConfigIssuesToFieldErrors(issues: readonly SiteConfigIssue[]): FieldError[] {
  return issues.map((i) => ({ field: i.field, message: i.message, code: i.code }));
}

/**
 * `GET /admin/tenants/:id/site/draft`. `config` es el borrador completo (válido contra `TenantSiteSchema`).
 * `featureIssues` lista lo que hoy no permite el plan del cliente: el editor lo muestra ("Sección no incluida
 * en el plan") y la API lo rechaza al publicar.
 */
export const SiteDraftDtoSchema = z.object({
  config: TenantSiteSchema,
  /** Versión publicada de la que partió el borrador (`null` si nunca se publicó). */
  basedOnVersion: SiteVersionNumberSchema.nullable(),
  /** Versión que sirve hoy el sitio (`TenantSite.publishedVersion`; `null` si nunca se publicó). */
  publishedVersion: SiteVersionNumberSchema.nullable(),
  updatedAt: UtcInstantSchema,
  /** Quién lo editó por última vez (id; sin nombre ni email). */
  updatedBy: z.uuid().nullable(),
  hasUnpublishedChanges: z.boolean(),
  featureIssues: z.array(SiteConfigIssueSchema),
});
export type SiteDraftDto = z.infer<typeof SiteDraftDtoSchema>;
export const SiteDraftResponseSchema = apiSuccessSchema(SiteDraftDtoSchema);
export type SiteDraftResponse = z.infer<typeof SiteDraftResponseSchema>;

/**
 * `PATCH /admin/tenants/:id/site/draft`. Lleva el borrador COMPLETO (las secciones son una lista ordenada: no
 * hay un PATCH por campo que sea seguro). Estricto. `expectedUpdatedAt` es el `updatedAt` que el editor leyó:
 * si otro superadmin guardó en el medio, la API responde 409 `CONFLICT` en vez de pisar su trabajo.
 */
export const SaveSiteDraftSchema = z.strictObject({
  config: TenantSiteSchema,
  expectedUpdatedAt: UtcInstantSchema.optional(),
});
export type SaveSiteDraft = z.infer<typeof SaveSiteDraftSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Versiones.
 * ------------------------------------------------------------------------------------------------------- */

const versionShape = {
  version: SiteVersionNumberSchema,
  status: SiteVersionStatusSchema,
  /** `true` si es la que sirve hoy el sitio (`version === TenantSite.publishedVersion`). */
  isCurrent: z.boolean(),
  /** Si nació de un rollback: la versión que se copió. */
  restoredFromVersion: SiteVersionNumberSchema.nullable(),
  /** Autor: id del superadmin (`null` si la creó un script, p. ej. el seed de `onboard`). Sin nombre ni email. */
  authorId: z.uuid().nullable(),
  createdAt: UtcInstantSchema,
  publishedAt: UtcInstantSchema.nullable(),
  note: NoteSchema.nullable(),
};

type VersionShape = {
  version: number;
  status: z.infer<typeof SiteVersionStatusSchema>;
  isCurrent: boolean;
  restoredFromVersion: number | null;
  publishedAt: string | null;
};

function refineVersion(v: VersionShape, ctx: z.RefinementCtx): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  switch (v.status) {
    case "draft":
      if (v.publishedAt !== null || v.isCurrent) issue("status", "Un borrador no está publicado");
      if (v.restoredFromVersion !== null)
        issue("restoredFromVersion", "Un borrador no es un rollback");
      break;
    case "published":
      if (v.publishedAt === null) issue("publishedAt", "Una versión publicada debe tener fecha");
      if (v.restoredFromVersion !== null) {
        issue("restoredFromVersion", "Una publicación normal no restaura otra versión");
      }
      break;
    case "rolled_back":
      if (v.publishedAt === null)
        issue("publishedAt", "Un rollback debe tener fecha de publicación");
      if (v.restoredFromVersion === null) {
        issue("restoredFromVersion", "Un rollback debe indicar la versión que restauró");
      } else if (v.restoredFromVersion >= v.version) {
        issue("restoredFromVersion", "Un rollback restaura una versión anterior");
      }
      break;
  }
}

export const TenantSiteVersionDtoSchema = z.object(versionShape).superRefine(refineVersion);
export type TenantSiteVersionDto = z.infer<typeof TenantSiteVersionDtoSchema>;

/** `GET /admin/tenants/:id/site/versions/:version`: la versión con su configuración completa (solo lectura). */
export const TenantSiteVersionDetailDtoSchema = z
  .object({ ...versionShape, config: TenantSiteSchema })
  .superRefine(refineVersion);
export type TenantSiteVersionDetailDto = z.infer<typeof TenantSiteVersionDetailDtoSchema>;

/** `GET /admin/tenants/:id/site/versions` (más nueva primero por defecto; las versiones son permanentes). */
export const SiteVersionListQuerySchema = z.object({
  status: SiteVersionStatusSchema.optional(),
  page: paginationShape.page,
  pageSize: paginationShape.pageSize,
  order: paginationShape.order,
});
export type SiteVersionListQuery = z.infer<typeof SiteVersionListQuerySchema>;
export const SiteVersionListDtoSchema = paginatedSchema(TenantSiteVersionDtoSchema);
export type SiteVersionListDto = z.infer<typeof SiteVersionListDtoSchema>;
export const SiteVersionListResponseSchema = apiSuccessSchema(SiteVersionListDtoSchema);
export type SiteVersionListResponse = z.infer<typeof SiteVersionListResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Publicar y rollback.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Clave de idempotencia del `OutboxJob` de revalidación de una versión: una por tenant y versión, así que un
 * reintento del request no encola dos veces y un rollback (versión nueva) sí encola la suya.
 */
export function siteRevalidateIdempotencyKey(tenantId: string, version: number): string {
  return `site:${tenantId.toLowerCase()}:v${version}:revalidate`;
}

/**
 * Invalidación al publicar o revertir (L07): los tags de `buildSiteRevalidationTags` (site, sitemap,
 * locations, listings). El job se inserta en la misma transacción que la versión (outbox) y el worker llama al
 * sitio con `REVALIDATE_SECRET`; la API no espera al sitio.
 */
export function buildSitePublishRevalidation(
  tenantId: string,
  version: number,
): { tags: string[]; idempotencyKey: string } {
  return {
    tags: buildSiteRevalidationTags(tenantId),
    idempotencyKey: siteRevalidateIdempotencyKey(tenantId, version),
  };
}

/** `POST /admin/tenants/:id/site/publish`. Estricto. `expectedUpdatedAt`: igual que al guardar el borrador. */
export const PublishSiteRequestSchema = z.strictObject({
  expectedUpdatedAt: UtcInstantSchema.optional(),
  note: NoteSchema.optional(),
});
export type PublishSiteRequest = z.infer<typeof PublishSiteRequestSchema>;

/**
 * `POST /admin/tenants/:id/site/rollback/:version`. Estricto. Si el borrador tiene cambios sin publicar, el
 * rollback los reemplazaría (L07: la versión elegida se copia al borrador): la API responde 409 salvo que el
 * superadmin confirme con `discardDraft: true` (ver informe de M9-01).
 */
export const RollbackSiteRequestSchema = z.strictObject({
  discardDraft: z.boolean("Indicá si descartás el borrador").default(false),
  note: NoteSchema.optional(),
});
export type RollbackSiteRequest = z.infer<typeof RollbackSiteRequestSchema>;

export type SiteRollbackCheck =
  | { ok: true }
  | {
      ok: false;
      code: Extract<ErrorCode, "INVALID_TRANSITION">;
      reason: "nothing_published" | "not_previous";
    };

/**
 * Reglas del rollback: hay algo publicado y la versión elegida es ANTERIOR a la vigente (no la misma ni una
 * futura). Que la versión exista lo resuelve la API (404).
 */
export function checkSiteRollback(input: {
  currentVersion: number | null;
  targetVersion: number;
}): SiteRollbackCheck {
  const { currentVersion, targetVersion } = input;
  if (currentVersion === null) {
    return { ok: false, code: "INVALID_TRANSITION", reason: "nothing_published" };
  }
  if (targetVersion >= currentVersion) {
    return { ok: false, code: "INVALID_TRANSITION", reason: "not_previous" };
  }
  return { ok: true };
}

/** Resultado de publicar o revertir. `version` es SIEMPRE una versión nueva. */
export const SitePublishResultDtoSchema = z
  .object({
    version: SiteVersionNumberSchema,
    status: z.enum(["published", "rolled_back"]),
    previousVersion: SiteVersionNumberSchema.nullable(),
    restoredFromVersion: SiteVersionNumberSchema.nullable(),
    publishedAt: UtcInstantSchema,
    revalidation: z.object({
      tags: z.array(CacheTagSchema).min(1).max(REVALIDATE_MAX_TAGS),
      idempotencyKey: IdempotencyKeySchema,
    }),
  })
  .superRefine((r, ctx) => {
    if (r.status === "rolled_back" && r.restoredFromVersion === null) {
      ctx.addIssue({
        code: "custom",
        path: ["restoredFromVersion"],
        message: "Un rollback debe indicar la versión que restauró",
      });
    }
    if (r.status === "published" && r.restoredFromVersion !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["restoredFromVersion"],
        message: "Una publicación normal no restaura otra versión",
      });
    }
    if (r.previousVersion !== null && r.previousVersion >= r.version) {
      ctx.addIssue({
        code: "custom",
        path: ["previousVersion"],
        message: "La versión anterior debe ser menor que la nueva",
      });
    }
  });
export type SitePublishResultDto = z.infer<typeof SitePublishResultDtoSchema>;
export const SitePublishResponseSchema = apiSuccessSchema(SitePublishResultDtoSchema);
export type SitePublishResponse = z.infer<typeof SitePublishResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Vista previa protegida (L07, D1.5 punto 3, draft mode de Next).
 * ------------------------------------------------------------------------------------------------------- */

export const PREVIEW_TOKEN_SCOPE = "site-preview";
/** Vida del token de vista previa (propuesta): alcanza para abrir el iframe y no para reutilizarlo. */
export const PREVIEW_TOKEN_TTL_SECONDS = 300;
/** Tope duro: un token con una vida mayor se rechaza aunque la firma sea buena. */
export const PREVIEW_TOKEN_MAX_TTL_SECONDS = 600;
/** Desfase de relojes tolerado entre la API y el sitio. */
export const PREVIEW_CLOCK_SKEW_SECONDS = 30;
/** La respuesta de la vista previa no se cachea ni se indexa y NO cuenta en las métricas (D3 punto 5). */
export const PREVIEW_CACHE_CONTROL = "private, no-store";
export const PREVIEW_ROBOTS_TAG = "noindex, nofollow";

/**
 * Contenido firmado del token. Alcance de UN tenant, vida corta, un identificador de un solo uso (`jti`) y
 * NADA más: sin email, nombre, rol ni id de usuario (sin datos personales; el autor queda en el `AuditLog`).
 * Estricto: un campo de más (p. ej. `email`) invalida el token.
 */
export const PreviewTokenClaimsSchema = z
  .strictObject({
    v: z.literal(1, "La versión del token no es válida"),
    scope: z.literal(PREVIEW_TOKEN_SCOPE, "El alcance del token no es válido"),
    tenantId: z.uuid("El token no es válido"),
    jti: z.uuid("El token no es válido"),
    /** Emisión y vencimiento, en segundos desde la época. */
    iat: z.number().int().positive(),
    exp: z.number().int().positive(),
  })
  .refine((c) => c.exp > c.iat, { error: "El token no es válido", path: ["exp"] })
  .refine((c) => c.exp - c.iat <= PREVIEW_TOKEN_MAX_TTL_SECONDS, {
    error: "El token dura demasiado",
    path: ["exp"],
  });
export type PreviewTokenClaims = z.infer<typeof PreviewTokenClaimsSchema>;

/** Forma del token en el cable: `<claims en base64url>.<HMAC-SHA256 en base64url>` (la firma la calcula la API). */
export const PreviewTokenSchema = z
  .string("El token es obligatorio")
  .max(1024, "El token no es válido")
  .regex(/^[A-Za-z0-9_-]{16,800}\.[A-Za-z0-9_-]{43}$/, "El token no es válido");

export type PreviewClaimsCheck =
  { ok: true } | { ok: false; reason: "wrong_tenant" | "expired" | "not_yet_valid" };

/**
 * Chequeo de las claims ya verificadas por firma: el tenant coincide con el del sitio que las recibe y la
 * vigencia (con `PREVIEW_CLOCK_SKEW_SECONDS` de tolerancia). El "un solo uso" (`jti`) lo hace quien guarda
 * estado. Las respuestas al cliente no distinguen el motivo (401 genérico).
 */
export function checkPreviewClaims(
  claims: PreviewTokenClaims,
  ctx: { tenantId: string; nowSeconds: number },
): PreviewClaimsCheck {
  if (claims.tenantId.toLowerCase() !== ctx.tenantId.toLowerCase()) {
    return { ok: false, reason: "wrong_tenant" };
  }
  if (ctx.nowSeconds >= claims.exp + PREVIEW_CLOCK_SKEW_SECONDS)
    return { ok: false, reason: "expired" };
  if (claims.iat - PREVIEW_CLOCK_SKEW_SECONDS > ctx.nowSeconds) {
    return { ok: false, reason: "not_yet_valid" };
  }
  return { ok: true };
}

/** Claims nuevas para un tenant (el `jti` lo genera la API). Función pura con el reloj inyectado. */
export function buildPreviewClaims(input: {
  tenantId: string;
  jti: string;
  now: Date;
  ttlSeconds?: number;
}): PreviewTokenClaims {
  const iat = Math.floor(input.now.getTime() / 1000);
  return {
    v: 1,
    scope: PREVIEW_TOKEN_SCOPE,
    tenantId: input.tenantId,
    jti: input.jti,
    iat,
    exp: iat + (input.ttlSeconds ?? PREVIEW_TOKEN_TTL_SECONDS),
  };
}

/** `POST /admin/tenants/:id/site/preview`: sin parámetros. Estricto. */
export const CreateSitePreviewRequestSchema = z.strictObject({});
export type CreateSitePreviewRequest = z.infer<typeof CreateSitePreviewRequestSchema>;

/**
 * La dirección que abre el iframe lleva el token: es una credencial de corta vida, no se loguea ni se guarda.
 * `expiresAt` permite al editor pedir otra antes de que venza.
 */
export const SitePreviewDtoSchema = z.object({
  url: z.url({ protocol: /^https$/, message: "La dirección de la vista previa debe ser https" }),
  expiresAt: UtcInstantSchema,
  ttlSeconds: z.number().int().min(1).max(PREVIEW_TOKEN_MAX_TTL_SECONDS),
});
export type SitePreviewDto = z.infer<typeof SitePreviewDtoSchema>;
export const SitePreviewResponseSchema = apiSuccessSchema(SitePreviewDtoSchema);
export type SitePreviewResponse = z.infer<typeof SitePreviewResponseSchema>;

/**
 * Sitio -> API (con la firma HMAC del sitio, que fija el tenant): canjear el token por el borrador. El
 * `tenantId` NO viaja: sale de la firma, y la API lo compara con el de las claims. Un solo uso (`jti`).
 */
export const ExchangeSitePreviewRequestSchema = z.strictObject({ token: PreviewTokenSchema });
export type ExchangeSitePreviewRequest = z.infer<typeof ExchangeSitePreviewRequestSchema>;

/**
 * El borrador listo para renderizar: misma forma que `PublicSiteDto` más `preview: true`. `version` es la que
 * tendría al publicarse (`publishedVersion + 1`). Mismo filtrado que el sitio público (secciones visibles,
 * idiomas efectivos): no revela nada que el público no vería, salvo el borrador en sí.
 */
export const PublicSitePreviewDtoSchema = PublicSiteDtoSchema.extend({ preview: z.literal(true) });
export type PublicSitePreviewDto = z.infer<typeof PublicSitePreviewDtoSchema>;
export const PublicSitePreviewResponseSchema = apiSuccessSchema(PublicSitePreviewDtoSchema);
export type PublicSitePreviewResponse = z.infer<typeof PublicSitePreviewResponseSchema>;
