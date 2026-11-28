import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import { CashTransferKindSchema } from "../../enums/management/cash-transfer.enums.js";
import { LocalDaySchema } from "../common/local-day.js";
import { ReversalSchema } from "../ledger/ledger.schema.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";

/**
 * Entradas de los traspasos entre cajas (`CashTransfer`, modelo-datos §8.3.1, L18-22..24 y L22-13). Ningún cuerpo
 * lleva `tenantId`, la cuenta del libro ni el monto de honorarios del libro: el servidor arma el asiento. La clave
 * de idempotencia viaja en la cabecera `Idempotency-Key`.
 */

/** Largo máximo de la referencia de un traspaso. */
export const CASH_TRANSFER_REFERENCE_MAX = 60;

export const CashTransferIdParamSchema = z.object({ id: z.uuid("El traspaso no es válido") });

/**
 * `POST /cash/transfers` (con `Idempotency-Key`; el retiro de fondos propios es solo del `owner`).
 *
 * - `deposit`: efectivo → banco, misma custodia y moneda.
 * - `between_accounts`: misma custodia y moneda.
 * - `own_funds_withdrawal` (asiento E): de una caja de terceros a una propia. `feesRecognizedAmount` es la parte
 *   que son **honorarios** (cancela `2.7` y reconoce el ingreso `4.1`, L18-22); no puede superar el monto ni el
 *   saldo de `2.7`. El resto (`amount − feesRecognizedAmount`) son fondos propios ya reconocidos, como los
 *   punitorios de la inmobiliaria (L18-24): solo mueve plata. Después del traspaso las cajas de terceros deben
 *   seguir cubriendo los pasivos de terceros (409 `INSUFFICIENT_THIRD_PARTY_FUNDS`, INV-07).
 *
 * En los otros dos tipos `feesRecognizedAmount` es siempre 0.
 */
export const CashTransferCreateSchema = z
  .object({
    kind: CashTransferKindSchema,
    fromCashAccountId: z.uuid("La caja de origen no es válida"),
    toCashAccountId: z.uuid("La caja de destino no es válida"),
    amount: AmountSchema,
    feesRecognizedAmount: NonNegativeAmountSchema.default(0),
    occurredOn: LocalDaySchema,
    reference: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z
        .string("La referencia debe ser un texto")
        .trim()
        .max(
          CASH_TRANSFER_REFERENCE_MAX,
          `La referencia no puede superar los ${CASH_TRANSFER_REFERENCE_MAX} caracteres`,
        )
        .refine((v) => !CONTROL_CHARS.test(v), "La referencia contiene caracteres no permitidos")
        .optional(),
    ),
  })
  .superRefine((v, ctx) => {
    if (v.fromCashAccountId === v.toCashAccountId) {
      ctx.addIssue({
        code: "custom",
        path: ["toCashAccountId"],
        message: "La caja de origen y la de destino deben ser distintas",
      });
    }
    if (v.feesRecognizedAmount > v.amount) {
      ctx.addIssue({
        code: "custom",
        path: ["feesRecognizedAmount"],
        message: "Los honorarios no pueden superar el monto del traspaso",
      });
    }
    if (v.kind !== "own_funds_withdrawal" && v.feesRecognizedAmount !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["feesRecognizedAmount"],
        message: "Solo el retiro de fondos propios reconoce honorarios",
      });
    }
  });
export type CashTransferCreate = z.infer<typeof CashTransferCreateSchema>;

/** Forma canónica del cuerpo de un traspaso, para el `requestHash` de la idempotencia. */
export function canonicalCashTransferRequest(body: CashTransferCreate): string {
  return JSON.stringify([
    body.kind,
    body.fromCashAccountId,
    body.toCashAccountId,
    body.amount,
    body.feesRecognizedAmount,
    body.occurredOn,
    body.reference ?? null,
  ]);
}

/** `GET /cash/transfers?from&to&page`: `from` y `to` son días de `occurredOn`. */
export const CashTransferListQuerySchema = z
  .object({
    from: LocalDaySchema.optional(),
    to: LocalDaySchema.optional(),
    ...paginationShape,
  })
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    error: "La fecha «desde» no puede ser posterior a «hasta»",
    path: ["from"],
  });
export type CashTransferListQuery = z.infer<typeof CashTransferListQuerySchema>;

/** `POST /cash/transfers/:id/reverse` (solo `owner`): el motivo codificado de toda reversa. */
export const CashTransferReverseSchema = ReversalSchema;
export type CashTransferReverse = z.infer<typeof CashTransferReverseSchema>;
