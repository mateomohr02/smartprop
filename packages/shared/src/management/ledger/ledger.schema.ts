import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { ReversalReasonCodeSchema } from "../../enums/management/ledger-reversal-reason.enum.js";
import { LedgerTransactionKindSchema } from "../../enums/management/ledger-transaction-kind.enum.js";
import { LocalDaySchema } from "../common/local-day.js";

/**
 * Cuerpo de toda reversa (`POST /<recurso>/:id/reverse` o `/void`, arquitectura «Gestión»): solo el motivo
 * codificado, nunca texto libre (podría contener datos personales). Los recursos que admiten una nota (el
 * cobro, hasta 140 caracteres) la agregan con `.extend()` en su propio contrato.
 *
 * La reversa **no modifica** el asiento original: inserta una transacción `reversal` con los movimientos al
 * revés y `reversesTransactionId` apuntando a la original (L22).
 */
export const ReversalSchema = z.object({
  reasonCode: ReversalReasonCodeSchema,
});
export type Reversal = z.infer<typeof ReversalSchema>;

const dateRangeShape = {
  from: LocalDaySchema.optional(),
  to: LocalDaySchema.optional(),
};

/** El rango debe ser coherente: `from <= to` (las fechas `AAAA-MM-DD` se comparan como texto). */
function isOrderedRange(range: { from?: string | undefined; to?: string | undefined }): boolean {
  return range.from === undefined || range.to === undefined || range.from <= range.to;
}
const RANGE_MESSAGE = "La fecha «desde» no puede ser posterior a «hasta»";

/** `GET /ledger/transactions?from&to&kind&page`: el libro diario. */
export const LedgerTransactionListQuerySchema = z
  .object({
    ...dateRangeShape,
    kind: LedgerTransactionKindSchema.optional(),
    ...paginationShape,
  })
  .refine(isOrderedRange, { error: RANGE_MESSAGE, path: ["from"] });
export type LedgerTransactionListQuery = z.infer<typeof LedgerTransactionListQuerySchema>;

/** `GET /cash-accounts/:id/movements?from&to&page`. */
export const LedgerMovementsQuerySchema = z
  .object({ ...dateRangeShape, ...paginationShape })
  .refine(isOrderedRange, { error: RANGE_MESSAGE, path: ["from"] });
export type LedgerMovementsQuery = z.infer<typeof LedgerMovementsQuerySchema>;

/** `GET /ledger/statements/lessee/:contractId?from&to`: cuenta corriente del inquilino (cuenta `1.4`). */
export const LesseeStatementParamSchema = z.object({
  contractId: z.uuid("El contrato no es válido"),
});
export const LesseeStatementQuerySchema = z
  .object(dateRangeShape)
  .refine(isOrderedRange, { error: RANGE_MESSAGE, path: ["from"] });
export type LesseeStatementQuery = z.infer<typeof LesseeStatementQuerySchema>;

/** `GET /ledger/statements/owner/:personId?currency&from&to`: cuenta corriente del propietario (`2.1` y `2.2`). */
export const OwnerStatementParamSchema = z.object({
  personId: z.uuid("La persona no es válida"),
});
export const OwnerStatementQuerySchema = z
  .object({ currency: ManagementCurrencySchema, ...dateRangeShape })
  .refine(isOrderedRange, { error: RANGE_MESSAGE, path: ["from"] });
export type OwnerStatementQuery = z.infer<typeof OwnerStatementQuerySchema>;

/** `GET /ledger/trial-balance?asOf`: balance de comprobación al cierre de un día (por defecto, hoy en el tenant). */
export const TrialBalanceQuerySchema = z.object({
  asOf: LocalDaySchema.optional(),
});
export type TrialBalanceQuery = z.infer<typeof TrialBalanceQuerySchema>;

/** `GET /ledger/transactions/:id`. */
export const LedgerTransactionParamSchema = z.object({
  id: z.uuid("La transacción no es válida"),
});
