import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { paginationShape } from "../common/pagination.schema.js";
import { CONTROL_CHARS, blankToUndefined } from "../common/text.schema.js";
import type { ErrorCode } from "../enums/error-code.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { ConsentTextVersionSchema } from "../leads/consent.schema.js";
import { COMMERCIAL_MESSAGE_MAX, COMMERCIAL_NOTE_MAX, COMMERCIAL_NOTE_MIN } from "./limits.js";

/**
 * Consultas comerciales en el backoffice (solo superadmin; tabla global, D20: es una de las tablas que el
 * backoffice necesita, NO un dato de tenant). Datos personales: la LISTA no los lleva; solo el DETALLE
 * (nombre, email, teléfono y mensaje), y quedan en null al anonimizarse.
 *
 * Estado derivado de `readAt` y `archivedAt` (no hay columna de estado): archivada si `archivedAt`, leída si
 * `readAt`, si no, sin leer. Archivar marca también como leída.
 */
const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

export const COMMERCIAL_INQUIRY_STATES = ["unread", "read", "archived"] as const;
export const CommercialInquiryStateSchema = z.enum(
  COMMERCIAL_INQUIRY_STATES,
  "El estado de la consulta no es válido",
);
export type CommercialInquiryState = z.infer<typeof CommercialInquiryStateSchema>;

/** Deriva el estado de las dos marcas de tiempo. */
export function commercialInquiryState(v: {
  readAt: unknown;
  archivedAt: unknown;
}): CommercialInquiryState {
  if (v.archivedAt !== null) return "archived";
  return v.readAt !== null ? "read" : "unread";
}

/* ---------------------------------------------------------------------------------------------------------
 * Lista.
 * ------------------------------------------------------------------------------------------------------- */

/** Filtro de estado: `open` (sin leer + leídas, por defecto), cada estado, o `all`. */
export const COMMERCIAL_INQUIRY_STATE_FILTERS = [
  "open",
  "unread",
  "read",
  "archived",
  "all",
] as const;

/**
 * `GET /admin/commercial-inquiries?state&from&to&page&pageSize&order`. `from`/`to` acotan `createdAt`
 * (instantes UTC, `from` no posterior a `to`). Sin búsqueda por texto: no se indexan datos personales.
 * Orden por `createdAt` (`desc` por defecto).
 */
export const CommercialInquiryListQuerySchema = z
  .object({
    state: z
      .enum(COMMERCIAL_INQUIRY_STATE_FILTERS, "El filtro de estado no es válido")
      .default("open"),
    from: UtcInstantSchema.optional(),
    to: UtcInstantSchema.optional(),
    page: paginationShape.page,
    pageSize: paginationShape.pageSize,
    order: paginationShape.order,
  })
  .superRefine((q, ctx) => {
    if (
      q.from !== undefined &&
      q.to !== undefined &&
      new Date(q.from).getTime() > new Date(q.to).getTime()
    ) {
      ctx.addIssue({ code: "custom", path: ["from"], message: "El rango de fechas es inválido" });
    }
  });
export type CommercialInquiryListQuery = z.infer<typeof CommercialInquiryListQuerySchema>;

/** Fila de la lista: SIN datos personales (ni nombre, ni email, ni teléfono, ni mensaje). */
export const CommercialInquiryListItemDtoSchema = z.object({
  id: z.uuid(),
  state: CommercialInquiryStateSchema,
  createdAt: UtcInstantSchema,
  readAt: UtcInstantSchema.nullable(),
  archivedAt: UtcInstantSchema.nullable(),
  anonymizedAt: UtcInstantSchema.nullable(),
});
export type CommercialInquiryListItemDto = z.infer<typeof CommercialInquiryListItemDtoSchema>;
export const CommercialInquiryListDtoSchema = paginatedSchema(CommercialInquiryListItemDtoSchema);
export type CommercialInquiryListDto = z.infer<typeof CommercialInquiryListDtoSchema>;
export const CommercialInquiryListResponseSchema = apiSuccessSchema(CommercialInquiryListDtoSchema);
export type CommercialInquiryListResponse = z.infer<typeof CommercialInquiryListResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Detalle.
 * ------------------------------------------------------------------------------------------------------- */

export const COMMERCIAL_INQUIRY_ACTIONS = ["mark_read", "archive", "unarchive"] as const;
export const CommercialInquiryActionNameSchema = z.enum(
  COMMERCIAL_INQUIRY_ACTIONS,
  "La acción no es válida",
);
export type CommercialInquiryActionName = z.infer<typeof CommercialInquiryActionNameSchema>;

/**
 * `GET /admin/commercial-inquiries/:id`: PII solo acá. Si `anonymizedAt` no es null, nombre, email, teléfono y
 * mensaje son null (retención de 90 días); si es null, nombre, email y mensaje son obligatorios.
 * `lastAction` sale del último cambio de estado (guardado en `AuditLog`).
 */
export const CommercialInquiryDetailDtoSchema = z
  .object({
    id: z.uuid(),
    state: CommercialInquiryStateSchema,
    createdAt: UtcInstantSchema,
    readAt: UtcInstantSchema.nullable(),
    archivedAt: UtcInstantSchema.nullable(),
    anonymizedAt: UtcInstantSchema.nullable(),
    name: z.string().max(120).nullable(),
    email: EmailSchema.nullable(),
    phone: z.string().max(30).nullable(),
    message: z.string().max(COMMERCIAL_MESSAGE_MAX).nullable(),
    consentTextVersion: ConsentTextVersionSchema,
    lastAction: z
      .object({
        action: CommercialInquiryActionNameSchema,
        at: UtcInstantSchema,
        note: z.string().max(COMMERCIAL_NOTE_MAX).nullable(),
      })
      .nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.state !== commercialInquiryState(v)) {
      ctx.addIssue({
        code: "custom",
        path: ["state"],
        message: "El estado no coincide con las fechas de lectura y archivo",
      });
    }
    if (v.archivedAt !== null && v.readAt === null) {
      ctx.addIssue({
        code: "custom",
        path: ["readAt"],
        message: "Una consulta archivada también está leída",
      });
    }
    const pii = [v.name, v.email, v.phone, v.message];
    if (v.anonymizedAt !== null && pii.some((x) => x !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["anonymizedAt"],
        message: "Una consulta anonimizada no puede traer datos personales",
      });
    }
    if (v.anonymizedAt === null && (v.name === null || v.email === null || v.message === null)) {
      ctx.addIssue({
        code: "custom",
        path: ["name"],
        message: "Una consulta sin anonimizar trae nombre, email y mensaje",
      });
    }
  });
export type CommercialInquiryDetailDto = z.infer<typeof CommercialInquiryDetailDtoSchema>;
export const CommercialInquiryDetailResponseSchema = apiSuccessSchema(
  CommercialInquiryDetailDtoSchema,
);
export type CommercialInquiryDetailResponse = z.infer<typeof CommercialInquiryDetailResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Acciones: marcar leída, archivar, desarchivar.
 * ------------------------------------------------------------------------------------------------------- */

const noteText = z
  .string("La nota debe ser un texto")
  .trim()
  .min(COMMERCIAL_NOTE_MIN, `La nota debe tener al menos ${COMMERCIAL_NOTE_MIN} caracteres`)
  .max(COMMERCIAL_NOTE_MAX, `La nota no puede superar los ${COMMERCIAL_NOTE_MAX} caracteres`)
  .refine(
    (v) => !CONTROL_CHARS.test(v.replace(/[\r\n\t]/g, " ")),
    "La nota contiene caracteres no permitidos",
  );

/** `POST /admin/commercial-inquiries/:id/read`: nota opcional (`""` = sin nota). Estricto. */
export const CommercialInquiryMarkReadSchema = z.strictObject({
  note: z.preprocess(blankToUndefined, noteText.optional()),
});
/** `POST /admin/commercial-inquiries/:id/unarchive`: nota opcional. Estricto. */
export const CommercialInquiryUnarchiveSchema = CommercialInquiryMarkReadSchema;
/** `POST /admin/commercial-inquiries/:id/archive`: nota OBLIGATORIA (por qué se archiva). Estricto. */
export const CommercialInquiryArchiveSchema = z.strictObject({ note: noteText });
export type CommercialInquiryMarkRead = z.infer<typeof CommercialInquiryMarkReadSchema>;
export type CommercialInquiryArchive = z.infer<typeof CommercialInquiryArchiveSchema>;

export type CommercialInquiryActionCheck =
  | { ok: true; next: CommercialInquiryState }
  | { ok: false; code: Extract<ErrorCode, "INVALID_TRANSITION"> };

/**
 * `mark_read` solo desde `unread`; `archive` desde `unread` o `read` (marca también la lectura);
 * `unarchive` solo desde `archived` y vuelve a `read`. Repetir una acción es `INVALID_TRANSITION` (409).
 */
export function checkCommercialInquiryAction(
  from: CommercialInquiryState,
  action: CommercialInquiryActionName,
): CommercialInquiryActionCheck {
  if (action === "mark_read" && from === "unread") return { ok: true, next: "read" };
  if (action === "archive" && from !== "archived") return { ok: true, next: "archived" };
  if (action === "unarchive" && from === "archived") return { ok: true, next: "read" };
  return { ok: false, code: "INVALID_TRANSITION" };
}
