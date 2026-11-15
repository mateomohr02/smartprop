import { z } from "zod";
import { paginationShape } from "../common/pagination.schema.js";
import { CONTROL_CHARS } from "../common/text.schema.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import { OutboxJobTypeSchema } from "../enums/outbox-job-type.enum.js";
import type { OutboxJobStatus } from "../enums/outbox-job-status.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { TenantSlugSchema } from "../tenants/tenant-slug.schema.js";
import { IdempotencyKeySchema } from "../site/revalidate.js";
import { ERROR_LOG_RETENTION_DAYS, ERROR_NOTE_MAX, ERROR_NOTE_MIN } from "./error-log.js";

/**
 * Sección "Envíos fallidos (outbox)" de B3 (D15, L08: tras N fallos hay alerta en el backoffice y el superadmin
 * puede reintentar). `GET /admin/outbox?status=failed` y `POST /admin/outbox/:id/retry`.
 *
 * SOLO ids y estado (RNF-06, D20): el DTO NO tiene `payload` ni destinatarios ni cuerpos de email. La última
 * falla viaja sanitizada con `redactErrorText` (ver `error-log.ts`). La `idempotencyKey` es de la forma
 * `lead:<id>:notify-tenant` (solo ids, D15): ASCII visible y acotada.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

export const OUTBOX_LAST_ERROR_DTO_MAX = 500;
export const OUTBOX_SORT_FIELDS = ["updatedAt", "createdAt", "attempts"] as const;

/**
 * `GET /admin/outbox?status=failed&type&tenantId&withoutTenant&from&to&sort&page&pageSize&order`. Solo se listan
 * los jobs `failed` (los pendientes los ve el worker). `from`/`to` acotan `updatedAt` (cuándo falló por última
 * vez); el rango no supera la retención de jobs.
 */
export const OutboxFailedListQuerySchema = z
  .object({
    status: z.literal("failed", "Solo se listan los envíos fallidos").default("failed"),
    type: OutboxJobTypeSchema.optional(),
    tenantId: z.uuid("El identificador de la inmobiliaria no es válido").optional(),
    /** Solo jobs sin tenant (alertas globales al superadmin). */
    withoutTenant: z
      .enum(["true", "false"], "El filtro no es válido")
      .transform((v) => v === "true")
      .optional(),
    from: UtcInstantSchema.optional(),
    to: UtcInstantSchema.optional(),
    sort: z.enum(OUTBOX_SORT_FIELDS, "El orden no es válido").default("updatedAt"),
    page: paginationShape.page,
    pageSize: paginationShape.pageSize,
    order: paginationShape.order,
  })
  .superRefine((q, ctx) => {
    if (q.tenantId !== undefined && q.withoutTenant === true) {
      ctx.addIssue({
        code: "custom",
        path: ["withoutTenant"],
        message: "No se puede filtrar por inmobiliaria y sin inmobiliaria a la vez",
      });
    }
    if (q.from !== undefined && q.to !== undefined) {
      const span = new Date(q.to).getTime() - new Date(q.from).getTime();
      if (span < 0) {
        ctx.addIssue({ code: "custom", path: ["from"], message: "El rango de fechas es inválido" });
      } else if (span > ERROR_LOG_RETENTION_DAYS * 86_400_000) {
        ctx.addIssue({
          code: "custom",
          path: ["to"],
          message: `El rango no puede superar los ${ERROR_LOG_RETENTION_DAYS} días`,
        });
      }
    }
  });
export type OutboxFailedListQuery = z.infer<typeof OutboxFailedListQuerySchema>;

/** Un envío fallido (prototipo: Tipo, Inmobiliaria, Intentos, Último error). Sin `payload`. */
export const OutboxFailedJobDtoSchema = z.object({
  id: z.uuid(),
  type: OutboxJobTypeSchema,
  /** `null` = alerta global sin tenant. */
  tenant: z.object({ id: z.uuid(), slug: TenantSlugSchema }).nullable(),
  /** Solo ids (`lead:<id>:notify-tenant`). */
  idempotencyKey: IdempotencyKeySchema,
  attempts: z.number().int().min(1),
  /** Última falla, ya sanitizada. */
  lastError: z.string().max(OUTBOX_LAST_ERROR_DTO_MAX).nullable(),
  createdAt: UtcInstantSchema,
  /** Cuándo falló por última vez. */
  failedAt: UtcInstantSchema,
});
export type OutboxFailedJobDto = z.infer<typeof OutboxFailedJobDtoSchema>;
export const OutboxFailedListDtoSchema = paginatedSchema(OutboxFailedJobDtoSchema);
export type OutboxFailedListDto = z.infer<typeof OutboxFailedListDtoSchema>;
export const OutboxFailedListResponseSchema = apiSuccessSchema(OutboxFailedListDtoSchema);
export type OutboxFailedListResponse = z.infer<typeof OutboxFailedListResponseSchema>;

/**
 * `POST /admin/outbox/:id/retry`: nota obligatoria (queda en el `AuditLog`). Estricto: el id va en la ruta y no
 * se acepta `payload`, `status` ni `tenantId` (el reintento no edita el job).
 */
export const RetryOutboxJobSchema = z.strictObject({
  note: z
    .string("Indicá una nota")
    .trim()
    .min(ERROR_NOTE_MIN, `La nota debe tener al menos ${ERROR_NOTE_MIN} caracteres`)
    .max(ERROR_NOTE_MAX, `La nota no puede superar los ${ERROR_NOTE_MAX} caracteres`)
    .refine(
      (v) => !CONTROL_CHARS.test(v.replace(/[\r\n\t]/g, " ")),
      "La nota contiene caracteres no permitidos",
    ),
});
export type RetryOutboxJob = z.infer<typeof RetryOutboxJobSchema>;

export type OutboxRetryCheck =
  | { ok: true; next: Extract<OutboxJobStatus, "pending"> }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION"> };

/**
 * Solo un job `failed` se reintenta (`failed` -> `pending`, con `nextRunAt` = ahora). Uno `pending` ya va a
 * correr y uno `done` ya se hizo: reintentarlo duplicaría el efecto (un email dos veces). 409 si no es `failed`.
 * La clave de idempotencia no cambia: los handlers siguen siendo idempotentes.
 */
export function checkOutboxRetry(from: OutboxJobStatus): OutboxRetryCheck {
  return from === "failed"
    ? { ok: true, next: "pending" }
    : { ok: false, code: "INVALID_TRANSITION" };
}

/** Resultado del reintento: el job queda `pending` y vuelve a empezar la cuenta de intentos. */
export const OutboxRetryResultDtoSchema = z.object({
  id: z.uuid(),
  status: z.literal("pending"),
  attempts: z.literal(0),
  retriedAt: UtcInstantSchema,
});
export type OutboxRetryResultDto = z.infer<typeof OutboxRetryResultDtoSchema>;
export const OutboxRetryResponseSchema = apiSuccessSchema(OutboxRetryResultDtoSchema);
export type OutboxRetryResponse = z.infer<typeof OutboxRetryResponseSchema>;
