import { z } from "zod";
import {
  ManagementCurrencySchema,
  type ManagementCurrency,
} from "../../enums/management/ledger-currency.enum.js";

/**
 * Clave idempotente de un asiento (`LedgerTransaction.idempotencyKey`): 1 a 200 caracteres ASCII visibles,
 * única por tenant. No es la cabecera `Idempotency-Key` del cliente (8 a 100): esa la usa el endpoint, y la
 * clave del asiento la deriva el servicio de los IDs de la operación (convención de abajo).
 */
export const LEDGER_IDEMPOTENCY_KEY_MAX = 200;

export const LedgerIdempotencyKeySchema = z
  .string("La clave de idempotencia es obligatoria")
  .min(1, "La clave de idempotencia no puede estar vacía")
  .max(LEDGER_IDEMPOTENCY_KEY_MAX, "La clave de idempotencia es demasiado larga")
  .regex(/^[\x21-\x7E]+$/, "La clave de idempotencia solo admite caracteres ASCII visibles");

const IdSchema = z.uuid("El identificador no es válido");

function keyOf(template: string, ...ids: string[]): string {
  for (const id of ids) IdSchema.parse(id);
  return template;
}

/**
 * Convención de claves (modelo-datos §8.3.1). Reintentar la misma clave devuelve la transacción existente, no
 * una segunda; así un reintento de red o un job repetido no duplica un asiento. Cada función valida que el ID
 * sea un UUID para que una clave nunca lleve texto libre ni datos personales.
 */
export const ledgerIdempotencyKey = {
  installmentIssue: (installmentId: string) =>
    keyOf(`installment:${installmentId}:issue`, installmentId),
  leasePayment: (paymentId: string) => keyOf(`lease_payment:${paymentId}`, paymentId),
  leasePaymentReversal: (paymentId: string) =>
    keyOf(`lease_payment:${paymentId}:reversal`, paymentId),
  expenseRegister: (expenseId: string) => keyOf(`expense:${expenseId}:register`, expenseId),
  expensePay: (expenseId: string) => keyOf(`expense:${expenseId}:pay`, expenseId),
  settlementPay: (settlementId: string) => keyOf(`settlement:${settlementId}:pay`, settlementId),
  cashTransfer: (transferId: string) => keyOf(`cash_transfer:${transferId}`, transferId),
  depositReceived: (contractId: string) => keyOf(`deposit:${contractId}:received`, contractId),
  /** Devolución del depósito en garantía (asiento F inverso, CO-05): `deposit:<contrato>:returned`. */
  depositReturned: (contractId: string) => keyOf(`deposit:${contractId}:returned`, contractId),
  /**
   * Apertura de una importación (O-77): la de cada moneda se parte en asientos de hasta `MAX_LEDGER_ENTRIES` movimientos,
   * numerados desde 1: `import:<trabajo>:opening:<moneda>:<n>`.
   */
  importOpening: (jobId: string, currency: ManagementCurrency, n: number) => {
    if (!Number.isInteger(n) || n < 1) throw new RangeError("El número de asiento debe ser >= 1");
    return keyOf(`import:${jobId}:opening:${ManagementCurrencySchema.parse(currency)}:${n}`, jobId);
  },
} as const;
