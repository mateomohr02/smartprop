import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import {
  LeasePaymentStatusSchema,
  PaymentMethodSchema,
} from "../../enums/management/payment.enums.js";
import { LocalDaySchema } from "../common/local-day.js";
import { ReversalSchema } from "../ledger/ledger.schema.js";
import { AmountSchema } from "../money/amount.js";

/**
 * Entradas de las cobranzas (`LeasePayment`, modelo-datos §8.3.6, L17 y L22). Ningún cuerpo lleva `tenantId`,
 * el importe de punitorios ni el reparto: el servidor calcula la imputación, los punitorios y las partes con las
 * funciones de `payment-rules`. La clave de idempotencia viaja en la cabecera `Idempotency-Key`
 * (`IdempotencyHeadersSchema`), no en el cuerpo.
 */

/** Largo máximo de la referencia del cobro (número de transferencia o de cheque). */
export const PAYMENT_REFERENCE_MAX = 60;
/** Largo máximo de la nota de una reversa de cobro. Vive en `LeasePayment`, no en el libro ni en `AuditLog`. */
export const PAYMENT_REVERSAL_NOTE_MAX = 140;

/** Texto opcional sin espacios en los bordes ni caracteres de control; vacío cuenta como ausente. */
function optionalShortText(label: string, max: number) {
  return z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z
      .string(`${label} debe ser un texto`)
      .trim()
      .max(max, `${label} no puede superar los ${max} caracteres`)
      .refine((v) => !CONTROL_CHARS.test(v), `${label} contiene caracteres no permitidos`)
      .optional(),
  );
}

export const PaymentIdParamSchema = z.object({ id: z.uuid("El cobro no es válido") });
export const ReceiptIdParamSchema = z.object({ id: z.uuid("El recibo no es válido") });
export const ContractDebtParamSchema = z.object({ id: z.uuid("El contrato no es válido") });

/**
 * `POST /payments` (con `Idempotency-Key`): registra un cobro del contrato en una caja. El monto es **un entero
 * en centavos** de la moneda del contrato; no se admite otra moneda ni un monto mayor que la deuda más los
 * punitorios (422 `CURRENCY_MISMATCH` y `PAYMENT_EXCEEDS_DEBT`). `reference` es el número de transferencia o de
 * cheque: no debe llevar datos personales.
 */
export const LeasePaymentCreateSchema = z.object({
  contractId: z.uuid("El contrato no es válido"),
  cashAccountId: z.uuid("La caja no es válida"),
  amount: AmountSchema,
  receivedOn: LocalDaySchema,
  method: PaymentMethodSchema,
  reference: optionalShortText("La referencia", PAYMENT_REFERENCE_MAX),
});
export type LeasePaymentCreate = z.infer<typeof LeasePaymentCreateSchema>;

/**
 * Forma canónica del cuerpo de un cobro, para el `requestHash` (SHA-256 que calcula la API): claves en orden
 * fijo, `reference` ausente igual a `null`. Misma clave de idempotencia y misma forma canónica → es un reintento
 * (200 con el cobro ya registrado); otra forma canónica → 409 `IDEMPOTENCY_CONFLICT`.
 */
export function canonicalLeasePaymentRequest(body: LeasePaymentCreate): string {
  return JSON.stringify([
    body.contractId,
    body.cashAccountId,
    body.amount,
    body.receivedOn,
    body.method,
    body.reference ?? null,
  ]);
}

/**
 * `GET /payments?contractId&from&to&status&page`: `from`/`to` son días de `receivedOn`. Un rango al revés
 * (`from` posterior a `to`) es inválido.
 */
export const LeasePaymentListQuerySchema = z
  .object({
    contractId: z.uuid("El contrato no es válido").optional(),
    from: LocalDaySchema.optional(),
    to: LocalDaySchema.optional(),
    status: LeasePaymentStatusSchema.optional(),
    ...paginationShape,
  })
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    error: "La fecha «desde» no puede ser posterior a «hasta»",
    path: ["from"],
  });
export type LeasePaymentListQuery = z.infer<typeof LeasePaymentListQuerySchema>;

/**
 * `POST /payments/:id/reverse` (L22): el motivo codificado de toda reversa más una nota opcional de hasta 140
 * caracteres (vive en el cobro, no en el libro; sin datos personales).
 */
export const LeasePaymentReverseSchema = ReversalSchema.extend({
  note: optionalShortText("La nota", PAYMENT_REVERSAL_NOTE_MAX),
});
export type LeasePaymentReverse = z.infer<typeof LeasePaymentReverseSchema>;

/**
 * `POST /installments/:id/void` (L22-09): anula una cuota emitida sin cobros con el motivo codificado. Es la
 * misma forma de toda reversa (`ReversalSchema`); sin cobros imputados, si no 409 `INSTALLMENT_HAS_PAYMENTS`.
 */
export const InstallmentVoidSchema = ReversalSchema;
export type InstallmentVoid = z.infer<typeof InstallmentVoidSchema>;

/**
 * `GET /contracts/:id/debt?asOf`: deuda del contrato a una fecha (por defecto, hoy en el tenant). Una fecha
 * futura se rechaza con 422 (la API la compara con «hoy» del tenant).
 */
export const ContractDebtQuerySchema = z.object({ asOf: LocalDaySchema.optional() });
export type ContractDebtQuery = z.infer<typeof ContractDebtQuerySchema>;
