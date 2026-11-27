import { z } from "zod";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { LedgerAccountCodeSchema } from "../../enums/management/ledger-account-code.enum.js";
import { LedgerAccountTypeSchema } from "../../enums/management/ledger-account-type.enum.js";
import { LedgerDirectionSchema } from "../../enums/management/ledger-direction.enum.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { LedgerNormalBalanceSchema } from "../../enums/management/ledger-normal-balance.enum.js";
import { ReversalReasonCodeSchema } from "../../enums/management/ledger-reversal-reason.enum.js";
import { LedgerSourceTypeSchema } from "../../enums/management/ledger-source-type.enum.js";
import { LedgerTransactionKindSchema } from "../../enums/management/ledger-transaction-kind.enum.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema, SignedAmountSchema } from "../money/amount.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs del libro para el panel (D47). Lista blanca de campos: el libro guarda solo IDs, códigos y montos; el
 * texto que ve una persona (`subjectLabel`: «García», «Contrato 12») se arma **al leer**, uniendo `Person` y
 * `LeaseContract` bajo RLS, y no se persiste. Todos los montos viajan como **enteros en la unidad mínima** con
 * su moneda; ningún valor viaja como decimal. Ningún DTO lleva `tenantId`, `txid` ni la clave de idempotencia.
 */

/** Cuenta del libro (`LedgerAccount`) con su nombre del plan y, si es una sub-cuenta, de quién es. */
export const LedgerAccountDtoSchema = z.object({
  id: z.uuid(),
  code: LedgerAccountCodeSchema,
  /** Nombre del plan de cuentas (`LEDGER_ACCOUNT_META[code].name`). */
  name: z.string(),
  type: LedgerAccountTypeSchema,
  normalBalance: LedgerNormalBalanceSchema,
  currency: ManagementCurrencySchema,
  personId: z.uuid().nullable(),
  contractId: z.uuid().nullable(),
  cashAccountId: z.uuid().nullable(),
  /** Texto de la persona, el contrato o la caja de la sub-cuenta; `null` en las cuentas sin sub-cuenta. */
  subjectLabel: z.string().nullable(),
  isActive: z.boolean(),
});
export type LedgerAccountDto = z.infer<typeof LedgerAccountDtoSchema>;

/** Origen de un asiento: la entidad de negocio que lo generó. */
export const LedgerSourceDtoSchema = z.object({
  type: LedgerSourceTypeSchema,
  id: z.uuid(),
});
export type LedgerSourceDto = z.infer<typeof LedgerSourceDtoSchema>;

/** Un movimiento de un asiento (`LedgerEntry`). `amount` es siempre positivo; el lado lo da `direction`. */
export const LedgerEntryDtoSchema = z.object({
  lineNo: z.number().int().min(1),
  account: LedgerAccountDtoSchema,
  direction: LedgerDirectionSchema,
  amount: AmountSchema,
  currency: ManagementCurrencySchema,
});
export type LedgerEntryDto = z.infer<typeof LedgerEntryDtoSchema>;

/** Asiento con sus movimientos (`GET /ledger/transactions` y `/:id`). */
export const LedgerTransactionDtoSchema = z.object({
  id: z.uuid(),
  kind: LedgerTransactionKindSchema,
  occurredOn: LocalDaySchema,
  source: LedgerSourceDtoSchema,
  /** Solo en `kind = 'reversal'`: la transacción que revierte. */
  reversesTransactionId: z.uuid().nullable(),
  /** La reversa de esta transacción, si la tiene (a lo sumo una, INV-03). */
  reversedByTransactionId: z.uuid().nullable(),
  reasonCode: ReversalReasonCodeSchema.nullable(),
  /** Usuario que la originó; `null` si la generó un job. */
  createdBy: z.uuid().nullable(),
  createdAt: UtcInstantSchema,
  entries: z.array(LedgerEntryDtoSchema).min(2),
});
export type LedgerTransactionDto = z.infer<typeof LedgerTransactionDtoSchema>;

export const LedgerTransactionListDtoSchema = paginatedSchema(LedgerTransactionDtoSchema);
export type LedgerTransactionListDto = z.infer<typeof LedgerTransactionListDtoSchema>;

/** Un movimiento de **una** cuenta (`GET /cash-accounts/:id/movements`): una fila de su extracto. */
export const LedgerLineDtoSchema = z.object({
  transactionId: z.uuid(),
  lineNo: z.number().int().min(1),
  occurredOn: LocalDaySchema,
  kind: LedgerTransactionKindSchema,
  source: LedgerSourceDtoSchema,
  direction: LedgerDirectionSchema,
  amount: AmountSchema,
  currency: ManagementCurrencySchema,
  createdAt: UtcInstantSchema,
});
export type LedgerLineDto = z.infer<typeof LedgerLineDtoSchema>;

export const LedgerLineListDtoSchema = paginatedSchema(LedgerLineDtoSchema);
export type LedgerLineListDto = z.infer<typeof LedgerLineListDtoSchema>;

/**
 * Saldo de una cuenta (vista `LedgerBalance`, INV-04): `balance` está en el sentido del saldo normal de la
 * cuenta (`débitos − créditos` en activo y gasto, `créditos − débitos` en el resto) y puede ser negativo.
 */
export const LedgerBalanceDtoSchema = z.object({
  accountId: z.uuid(),
  currency: ManagementCurrencySchema,
  debitTotal: NonNegativeAmountSchema,
  creditTotal: NonNegativeAmountSchema,
  balance: SignedAmountSchema,
});
export type LedgerBalanceDto = z.infer<typeof LedgerBalanceDtoSchema>;

/** Fila de una cuenta corriente: un movimiento y el saldo de la cuenta justo después (sentido del saldo normal). */
export const AccountStatementLineDtoSchema = LedgerLineDtoSchema.extend({
  balanceAfter: SignedAmountSchema,
});
export type AccountStatementLineDto = z.infer<typeof AccountStatementLineDtoSchema>;

/** Una cuenta dentro de un extracto, con su saldo inicial y final del período. */
export const AccountStatementSectionDtoSchema = z.object({
  account: LedgerAccountDtoSchema,
  /** Saldo al cierre del día anterior a `from`. */
  openingBalance: SignedAmountSchema,
  totalDebit: NonNegativeAmountSchema,
  totalCredit: NonNegativeAmountSchema,
  /** Saldo al cierre de `to`: `openingBalance` más el efecto de las líneas. */
  closingBalance: SignedAmountSchema,
  lines: z.array(AccountStatementLineDtoSchema),
});
export type AccountStatementSectionDto = z.infer<typeof AccountStatementSectionDtoSchema>;

/**
 * Cuenta corriente (`GET /ledger/statements/lessee/:contractId` y `/owner/:personId`). El inquilino tiene una
 * sección (cuenta `1.4` del contrato); el propietario, una por cuenta (`2.1` y `2.2`) en la moneda pedida.
 */
export const AccountStatementDtoSchema = z.object({
  from: LocalDaySchema,
  to: LocalDaySchema,
  currency: ManagementCurrencySchema,
  sections: z.array(AccountStatementSectionDtoSchema),
});
export type AccountStatementDto = z.infer<typeof AccountStatementDtoSchema>;

/**
 * Fila del balance de comprobación: totales de la cuenta y su saldo neto en la columna del lado en que quedó
 * (`debitBalance` o `creditBalance`; la otra es 0).
 */
export const TrialBalanceRowDtoSchema = z.object({
  account: LedgerAccountDtoSchema,
  debitTotal: NonNegativeAmountSchema,
  creditTotal: NonNegativeAmountSchema,
  debitBalance: NonNegativeAmountSchema,
  creditBalance: NonNegativeAmountSchema,
});
export type TrialBalanceRowDto = z.infer<typeof TrialBalanceRowDtoSchema>;

/** Balance de comprobación de una moneda. `balanced` es `totalDebitBalance === totalCreditBalance` (INV-01). */
export const TrialBalanceCurrencyDtoSchema = z
  .object({
    currency: ManagementCurrencySchema,
    rows: z.array(TrialBalanceRowDtoSchema),
    totalDebitBalance: NonNegativeAmountSchema,
    totalCreditBalance: NonNegativeAmountSchema,
    balanced: z.boolean(),
  })
  .refine((v) => v.balanced === (v.totalDebitBalance === v.totalCreditBalance), {
    error: "El indicador de balance no coincide con los totales",
    path: ["balanced"],
  });
export type TrialBalanceCurrencyDto = z.infer<typeof TrialBalanceCurrencyDtoSchema>;

/** `GET /ledger/trial-balance?asOf`: saldo por cuenta y moneda al cierre de `asOf`; la suma cuadra por moneda. */
export const TrialBalanceDtoSchema = z.object({
  asOf: LocalDaySchema,
  currencies: z.array(TrialBalanceCurrencyDtoSchema),
});
export type TrialBalanceDto = z.infer<typeof TrialBalanceDtoSchema>;
