import { z } from "zod";
import {
  LedgerDirectionSchema,
  type LedgerDirection,
} from "../../enums/management/ledger-direction.enum.js";
import { LedgerSourceTypeSchema } from "../../enums/management/ledger-source-type.enum.js";
import { LedgerTransactionKindSchema } from "../../enums/management/ledger-transaction-kind.enum.js";
import {
  ManagementCurrencySchema,
  type ManagementCurrency,
} from "../../enums/management/ledger-currency.enum.js";
import { ReversalReasonCodeSchema } from "../../enums/management/ledger-reversal-reason.enum.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountBigintSchema } from "../money/amount.js";
import { LedgerIdempotencyKeySchema } from "./idempotency-keys.js";

/**
 * Entrada de `postTransaction()` (arquitectura «Gestión»): el único camino hacia el libro. No es el cuerpo de
 * ningún endpoint (no existe `POST /ledger/*`): la usa el servicio `ledger` para validar **antes** de insertar;
 * la base la vuelve a verificar al confirmar (trigger diferido, modelo-datos §8.6), y servicio y base nunca
 * discrepan. Los montos son `bigint`.
 */
export const LedgerEntryInputSchema = z.object({
  accountId: z.uuid("La cuenta no es válida"),
  direction: LedgerDirectionSchema,
  amount: AmountBigintSchema,
  currency: ManagementCurrencySchema,
});
export type LedgerEntryInput = z.infer<typeof LedgerEntryInputSchema>;

export type LedgerEntriesIssue =
  | { code: "TOO_FEW_ENTRIES" }
  | { code: "MISSING_SIDE"; currency: ManagementCurrency }
  | { code: "UNBALANCED"; currency: ManagementCurrency; debits: bigint; credits: bigint };

/**
 * Verifica el asiento como lo hace la base al confirmar (INV-01): al menos dos movimientos y, **por moneda**,
 * al menos un débito y un crédito con `Σ débitos = Σ créditos`. Devuelve los problemas (vacío = válido), uno
 * por moneda con falla, en orden de aparición.
 */
export function checkLedgerEntries(
  entries: readonly { direction: LedgerDirection; amount: bigint; currency: ManagementCurrency }[],
): LedgerEntriesIssue[] {
  if (entries.length < 2) return [{ code: "TOO_FEW_ENTRIES" }];

  const byCurrency = new Map<
    ManagementCurrency,
    { debits: bigint; credits: bigint; debitCount: number; creditCount: number }
  >();
  for (const entry of entries) {
    const acc = byCurrency.get(entry.currency) ?? {
      debits: 0n,
      credits: 0n,
      debitCount: 0,
      creditCount: 0,
    };
    if (entry.direction === "debit") {
      acc.debits += entry.amount;
      acc.debitCount += 1;
    } else {
      acc.credits += entry.amount;
      acc.creditCount += 1;
    }
    byCurrency.set(entry.currency, acc);
  }

  const issues: LedgerEntriesIssue[] = [];
  for (const [currency, acc] of byCurrency) {
    if (acc.debitCount === 0 || acc.creditCount === 0) {
      issues.push({ code: "MISSING_SIDE", currency });
    } else if (acc.debits !== acc.credits) {
      issues.push({ code: "UNBALANCED", currency, debits: acc.debits, credits: acc.credits });
    }
  }
  return issues;
}

/** Tope de movimientos de un asiento (un cobro con imputaciones a muchas cuotas no se acerca a esto). */
export const MAX_LEDGER_ENTRIES = 100;

/** Movimientos de un asiento: entre dos y `MAX_LEDGER_ENTRIES`, balanceados por moneda. */
export const LedgerEntriesInputSchema = z
  .array(LedgerEntryInputSchema, "Los movimientos son obligatorios")
  .min(2, "El asiento necesita al menos dos movimientos")
  .max(MAX_LEDGER_ENTRIES, `El asiento no puede tener más de ${MAX_LEDGER_ENTRIES} movimientos`)
  .superRefine((entries, ctx) => {
    for (const issue of checkLedgerEntries(entries)) {
      if (issue.code === "MISSING_SIDE") {
        ctx.addIssue({
          code: "custom",
          message: `El asiento en ${issue.currency} necesita al menos un débito y un crédito`,
        });
      } else if (issue.code === "UNBALANCED") {
        ctx.addIssue({
          code: "custom",
          message: `El asiento en ${issue.currency} no está balanceado: los débitos y los créditos deben sumar lo mismo`,
        });
      }
    }
  });

export const PostTransactionInputSchema = z
  .object({
    kind: LedgerTransactionKindSchema,
    /** Día de negocio. La API valida además que no sea futuro ni anterior a 62 días (`classifyOccurredOn`). */
    occurredOn: LocalDaySchema,
    source: z.object({ type: LedgerSourceTypeSchema, id: z.uuid("El origen no es válido") }),
    idempotencyKey: LedgerIdempotencyKeySchema,
    entries: LedgerEntriesInputSchema,
    reversesTransactionId: z.uuid("La transacción a revertir no es válida").optional(),
    reasonCode: ReversalReasonCodeSchema.optional(),
    /** Usuario que la origina; `null` si la generó un job (cuotas). */
    createdBy: z.uuid("El usuario no es válido").nullable(),
  })
  .superRefine((input, ctx) => {
    const isReversal = input.kind === "reversal";
    if (isReversal && input.reversesTransactionId === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reversesTransactionId"],
        message: "La reversa debe indicar qué transacción revierte",
      });
    }
    if (!isReversal && input.reversesTransactionId !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reversesTransactionId"],
        message: "Solo una reversa puede indicar la transacción que revierte",
      });
    }
    if (isReversal && input.reasonCode === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reasonCode"],
        message: "La reversa debe indicar el motivo",
      });
    }
    if (!isReversal && input.reasonCode !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reasonCode"],
        message: "Solo una reversa lleva motivo",
      });
    }
  });
export type PostTransactionInput = z.infer<typeof PostTransactionInputSchema>;

/** Resultado de `postTransaction()`: `replayed` es `true` si la clave ya existía con el mismo contenido. */
export const PostTransactionResultSchema = z.object({
  transactionId: z.uuid(),
  replayed: z.boolean(),
});
export type PostTransactionResult = z.infer<typeof PostTransactionResultSchema>;
