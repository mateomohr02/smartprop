import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import {
  SettlementExcludableReferenceTypeSchema,
  SettlementStatusSchema,
} from "../../enums/management/settlement.enums.js";
import { LocalDaySchema } from "../common/local-day.js";
import { ReversalSchema } from "../ledger/ledger.schema.js";

/**
 * Entradas de las liquidaciones a propietarios (`OwnerSettlement`, modelo-datos §8.3.7, L18 y L22). Ningún cuerpo
 * lleva `tenantId`, importes ni líneas: el servidor reúne lo pendiente, calcula con `computeSettlement` y guarda la
 * foto. La clave de idempotencia del pago viaja en la cabecera `Idempotency-Key`.
 */

/** Largo máximo de la referencia del pago (número de transferencia), como la de un cobro. */
export const SETTLEMENT_PAYMENT_REFERENCE_MAX = 60;
/** Tope de ítems que se excluyen de un borrador (una liquidación grande tiene cientos de partes, no miles). */
export const MAX_SETTLEMENT_EXCLUSIONS = 500;

export const SettlementIdParamSchema = z.object({ id: z.uuid("La liquidación no es válida") });
export const OwnerPendingParamSchema = z.object({
  personId: z.uuid("El propietario no es válido"),
});

/**
 * `POST /settlements`: crea el borrador de un propietario en una moneda hasta una fecha de corte (L18-01). Si ya hay
 * un borrador de ese propietario y moneda, la API responde 200 con el existente. 422 `NOTHING_TO_LIQUIDATE` si no
 * hay nada.
 */
export const SettlementCreateSchema = z.object({
  ownerPersonId: z.uuid("El propietario no es válido"),
  currency: ManagementCurrencySchema,
  cutoffDate: LocalDaySchema,
});
export type SettlementCreate = z.infer<typeof SettlementCreateSchema>;

/**
 * `GET /owners/:personId/pending?currency&cutoffDate`: lo pendiente de liquidar de un propietario. Sin
 * `cutoffDate`, hoy en el tenant.
 */
export const OwnerPendingQuerySchema = z.object({
  currency: ManagementCurrencySchema,
  cutoffDate: LocalDaySchema.optional(),
});
export type OwnerPendingQuery = z.infer<typeof OwnerPendingQuerySchema>;

/** `GET /settlements?ownerPersonId&status&page`. */
export const SettlementListQuerySchema = z.object({
  ownerPersonId: z.uuid("El propietario no es válido").optional(),
  status: SettlementStatusSchema.optional(),
  ...paginationShape,
});
export type SettlementListQuery = z.infer<typeof SettlementListQuerySchema>;

const ExclusionSchema = z.object({
  referenceType: SettlementExcludableReferenceTypeSchema,
  referenceId: z.uuid("El ítem no es válido"),
});

/**
 * `PUT /settlements/:id/exclusions` (solo `draft`, 409 `INVALID_TRANSITION` si no): el conjunto **completo** de
 * ítems que se dejan para la próxima liquidación (L18-04). Reemplaza al anterior; una lista vacía los vuelve a
 * incluir a todos. Sin duplicados. El arrastre no se puede excluir.
 */
export const SettlementExclusionsSchema = z.object({
  excluded: z
    .array(ExclusionSchema, "Las exclusiones deben ser una lista")
    .max(
      MAX_SETTLEMENT_EXCLUSIONS,
      `No se pueden excluir más de ${MAX_SETTLEMENT_EXCLUSIONS} ítems`,
    )
    .refine(
      (items) =>
        new Set(items.map((i) => `${i.referenceType}:${i.referenceId}`)).size === items.length,
      "Hay ítems repetidos",
    ),
});
export type SettlementExclusions = z.infer<typeof SettlementExclusionsSchema>;

/**
 * `POST /settlements/:id/pay` (con `Idempotency-Key`). Con neto **positivo** exige la caja de terceros de la
 * moneda, desde la que se transfiere (asiento D). Con neto **cero o negativo** la liquidación se cierra sin
 * transferencia: no lleva caja (el servidor responde 422 `VALIDATION_ERROR` sobre `cashAccountId` si falta con neto
 * positivo o si se envía con neto no positivo). `paidOn` no puede ser futuro ni anterior a 62 días
 * (`BACKDATE_NOT_ALLOWED`). `reference` es el número de transferencia: sin datos personales.
 */
export const SettlementPaySchema = z.object({
  cashAccountId: z.uuid("La caja no es válida").optional(),
  paidOn: LocalDaySchema,
  reference: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z
      .string("La referencia debe ser un texto")
      .trim()
      .max(
        SETTLEMENT_PAYMENT_REFERENCE_MAX,
        `La referencia no puede superar los ${SETTLEMENT_PAYMENT_REFERENCE_MAX} caracteres`,
      )
      .refine((v) => !CONTROL_CHARS.test(v), "La referencia contiene caracteres no permitidos")
      .optional(),
  ),
});
export type SettlementPay = z.infer<typeof SettlementPaySchema>;

/** Forma canónica del cuerpo del pago, para el `requestHash` de la idempotencia. */
export function canonicalSettlementPayRequest(body: SettlementPay): string {
  return JSON.stringify([body.cashAccountId ?? null, body.paidOn, body.reference ?? null]);
}

/** `POST /settlements/:id/reverse-payment` (solo `owner`): el motivo codificado de toda reversa. */
export const SettlementReversePaymentSchema = ReversalSchema;
export type SettlementReversePayment = z.infer<typeof SettlementReversePaymentSchema>;
