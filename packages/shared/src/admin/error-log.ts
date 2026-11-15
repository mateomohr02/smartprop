import { z } from "zod";
import { paginationShape, searchTextSchema } from "../common/pagination.schema.js";
import { CONTROL_CHARS } from "../common/text.schema.js";
import { ErrorLogStatusSchema, type ErrorLogStatus } from "../enums/error-log-status.enum.js";
import { ErrorSourceSchema } from "../enums/error-source.enum.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { TenantSlugSchema } from "../tenants/tenant-slug.schema.js";

/**
 * Errores agrupados por `fingerprint` en el backoffice (B3, D17 "Registro de errores nativo"). Una fila de
 * `ErrorLog` = un grupo: el contador sube en vez de crear filas nuevas.
 *
 * SIN datos personales ni secretos (RNF-06, D20): el DTO lleva tipo, mensaje YA sanitizado, fuente, ruta y
 * método, versión desplegada y el tenant (id y slug) si lo hay. NO lleva `userId` (es un usuario: el
 * superadmin no lee `User`, SEC-15), ni cuerpo del request, ni cabeceras, ni IP. La lista no trae el stack;
 * el detalle lo trae ya filtrado por el servicio de `ErrorLog` (ver informe de M9-01b).
 * `redactErrorText` es una segunda barrera del mapeo a DTO, no reemplaza el filtro de origen.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

export const ERROR_MESSAGE_DTO_MAX = 500;
export const ERROR_STACK_DTO_MAX = 8000;
export const ERROR_NOTE_MIN = 5;
export const ERROR_NOTE_MAX = 500;
/** Retención del `ErrorLog` (arquitectura: 90 días): el rango de la consulta no puede ser mayor. */
export const ERROR_LOG_RETENTION_DAYS = 90;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const SECRET_KV_RE =
  /\b(password|passwd|pwd|secret|token|api[_-]?key|authorization)\b\s*[:=]\s*\S+/gi;
const LONG_TOKEN_RE = /\b[A-Za-z0-9_-]{32,}\b/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const IPV4_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;

/**
 * Segunda barrera antes de armar un DTO: tacha emails, JWT, `Bearer`, pares `clave=valor` de credenciales,
 * tokens largos, teléfonos e IPv4, quita caracteres de control y recorta. Pura e idempotente.
 */
export function redactErrorText(text: string, max: number = ERROR_MESSAGE_DTO_MAX): string {
  const clean = text
    .replace(/[\r\n\t]+/g, " ")
    .split("")
    .filter((ch) => !CONTROL_CHARS.test(ch))
    .join("")
    .replace(JWT_RE, "[token]")
    .replace(BEARER_RE, "$1 [token]")
    .replace(SECRET_KV_RE, "$1=[oculto]")
    .replace(EMAIL_RE, "[email]")
    .replace(IPV4_RE, "[ip]")
    .replace(LONG_TOKEN_RE, "[token]")
    .replace(PHONE_RE, "[numero]")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/* ---------------------------------------------------------------------------------------------------------
 * Lista.
 * ------------------------------------------------------------------------------------------------------- */

export const ERROR_LOG_SORT_FIELDS = ["lastSeenAt", "firstSeenAt", "count"] as const;

/**
 * `GET /admin/errors?status&source&tenantId&withoutTenant&search&from&to&sort&page&pageSize&order`.
 * `from`/`to` acotan `lastSeenAt` (instantes UTC); `from` no puede ser posterior a `to` ni el rango mayor a la
 * retención. Por defecto, los abiertos más recientes primero. `tenantId` y `withoutTenant` se excluyen entre sí.
 */
export const ErrorLogListQuerySchema = z
  .object({
    status: ErrorLogStatusSchema.default("open"),
    source: ErrorSourceSchema.optional(),
    tenantId: z.uuid("El identificador de la inmobiliaria no es válido").optional(),
    /** Solo errores sin tenant (API fuera de un tenant, login, jobs globales). */
    withoutTenant: z
      .enum(["true", "false"], "El filtro no es válido")
      .transform((v) => v === "true")
      .optional(),
    /** Busca en tipo, mensaje y ruta. */
    search: searchTextSchema,
    from: UtcInstantSchema.optional(),
    to: UtcInstantSchema.optional(),
    sort: z.enum(ERROR_LOG_SORT_FIELDS, "El orden no es válido").default("lastSeenAt"),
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
export type ErrorLogListQuery = z.infer<typeof ErrorLogListQuerySchema>;

const TenantRefSchema = z.object({ id: z.uuid(), slug: TenantSlugSchema });

const MessageSchema = z.string().max(ERROR_MESSAGE_DTO_MAX);

const itemShape = {
  id: z.uuid(),
  /** Hash de tipo + ruta + primera línea del stack: no identifica a nadie. */
  fingerprint: z.string().min(8).max(128),
  source: ErrorSourceSchema,
  errorType: z.string().min(1).max(200),
  message: MessageSchema,
  route: z.string().max(300).nullable(),
  method: z.string().max(10).nullable(),
  /** Commit desplegado al ocurrir (D17 "versión desplegada"). */
  release: z.string().max(80).nullable(),
  tenant: TenantRefSchema.nullable(),
  count: z.number().int().min(1),
  /**
   * `false` si el error no tiene tenant: esas filas no cuentan repeticiones (tercera ampliación de D20) y el
   * backoffice las muestra "sin conteo".
   */
  countKnown: z.boolean(),
  firstSeenAt: UtcInstantSchema,
  lastSeenAt: UtcInstantSchema,
  status: ErrorLogStatusSchema,
};

function refineCountKnown(
  v: { tenant: unknown; countKnown: boolean; firstSeenAt: string; lastSeenAt: string },
  ctx: z.RefinementCtx,
): void {
  if (v.tenant === null && v.countKnown) {
    ctx.addIssue({
      code: "custom",
      path: ["countKnown"],
      message: "Un error sin inmobiliaria no cuenta repeticiones",
    });
  }
  if (new Date(v.lastSeenAt).getTime() < new Date(v.firstSeenAt).getTime()) {
    ctx.addIssue({
      code: "custom",
      path: ["lastSeenAt"],
      message: "La última vez no puede ser anterior a la primera",
    });
  }
}

export const ErrorLogListItemDtoSchema = z.object(itemShape).superRefine(refineCountKnown);
export type ErrorLogListItemDto = z.infer<typeof ErrorLogListItemDtoSchema>;
export const ErrorLogListDtoSchema = paginatedSchema(ErrorLogListItemDtoSchema);
export type ErrorLogListDto = z.infer<typeof ErrorLogListDtoSchema>;
export const ErrorLogListResponseSchema = apiSuccessSchema(ErrorLogListDtoSchema);
export type ErrorLogListResponse = z.infer<typeof ErrorLogListResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Detalle y resolución.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * `GET /admin/errors/:id`: el grupo con su stack (ya filtrado; en el navegador llega minificado) y navegador.
 * `resolvedAt` y `resolvedNote` salen del último cambio de estado (guardado en `AuditLog`, ver informe).
 */
export const ErrorLogDetailDtoSchema = z
  .object({
    ...itemShape,
    stack: z.string().max(ERROR_STACK_DTO_MAX).nullable(),
    browser: z.string().max(200).nullable(),
    lastStatusChange: z
      .object({
        to: ErrorLogStatusSchema,
        at: UtcInstantSchema,
        note: z.string().max(ERROR_NOTE_MAX).nullable(),
      })
      .nullable(),
  })
  .superRefine(refineCountKnown);
export type ErrorLogDetailDto = z.infer<typeof ErrorLogDetailDtoSchema>;
export const ErrorLogDetailResponseSchema = apiSuccessSchema(ErrorLogDetailDtoSchema);
export type ErrorLogDetailResponse = z.infer<typeof ErrorLogDetailResponseSchema>;

/**
 * `POST /admin/errors/:id/resolve` y `POST /admin/errors/:id/reopen`: nota obligatoria (queda en el
 * `AuditLog`). Estricto: el id va en la ruta y el estado lo fija la acción, no el body.
 */
export const ErrorLogActionSchema = z.strictObject({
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
export type ErrorLogAction = z.infer<typeof ErrorLogActionSchema>;

export const ERROR_LOG_ACTIONS = ["resolve", "reopen"] as const;
export type ErrorLogActionName = (typeof ERROR_LOG_ACTIONS)[number];

export type ErrorLogActionCheck =
  | { ok: true; next: ErrorLogStatus }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION"> };

/**
 * Acciones del superadmin: `resolve` solo sobre un grupo `open`, `reopen` solo sobre uno `resolved`. Repetir
 * la acción es `INVALID_TRANSITION` (409). Si el error vuelve a ocurrir, el registro lo reabre solo (D17).
 */
export function checkErrorLogAction(
  from: ErrorLogStatus,
  action: ErrorLogActionName,
): ErrorLogActionCheck {
  if (action === "resolve" && from === "open") return { ok: true, next: "resolved" };
  if (action === "reopen" && from === "resolved") return { ok: true, next: "open" };
  return { ok: false, code: "INVALID_TRANSITION" };
}
