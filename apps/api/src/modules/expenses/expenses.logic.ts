import {
  expenseHasOwnerShares,
  installmentPeriodsDue,
  splitExpenseAmongOwners,
  type CashAccountKind,
  type CashCustody,
  type ExpenseCategory,
  type ExpenseChargedTo,
  type LedgerAccountCode,
} from "@smartprop/shared";
import { ledgerCodeForCashAccount } from "../ledger/ledger.service.js";

/**
 * Reglas puras de los gastos (L19): armado de los asientos y periodo del reintegro. Sin base, sin reloj, sin Express: se prueban con
 * numeros escritos a mano. La validacion de la caja (moneda, custodia, saldo) vive en `packages/shared` (`checkExpensePayment`).
 */

/** Cuenta del plan sobre la que va un movimiento; el servicio le busca (o le crea) su sub-cuenta con `ensureAccount`. */
export type ExpenseAccount =
  | { code: "2.1"; personId: string }
  | { code: "2.4"; personId: string }
  | { code: "5.2" }
  | { code: "1.1" | "1.2" | "1.3"; cashAccountId: string };

export interface ExpensePostingLine {
  account: ExpenseAccount;
  direction: "debit" | "credit";
  amount: bigint;
}

/** Clave estable de una cuenta (ordena el alta de las sub-cuentas: dos gastos no las crean en orden opuesto). */
export function expenseAccountKey(account: ExpenseAccount): string {
  return [
    account.code,
    "cashAccountId" in account ? account.cashAccountId : "",
    "personId" in account ? account.personId : "",
  ].join("|");
}

export interface ExpenseSharePart {
  personId: string;
  amount: bigint;
}

/**
 * Partes por titular (L19-02): `splitByShares` sobre los titulares del contrato o del inmueble. Un gasto de la inmobiliaria no tiene
 * partes. Una parte de monto cero (un monto chico entre muchos titulares) no se guarda: no cambia ninguna suma.
 */
export function planExpenseShares(
  chargedTo: ExpenseChargedTo,
  amount: bigint,
  owners: readonly { personId: string; shareBp: number }[],
): ExpenseSharePart[] {
  return splitExpenseAmongOwners(chargedTo, amount, owners).filter((part) => part.amount > 0n);
}

/**
 * Asiento C de reconocimiento (L19-01, L19-02, L19-03, L19-04): Debe `2.1` de cada titular (o `5.2` si el gasto es de la inmobiliaria)
 * y Haber `2.4` del proveedor por el total. Equilibrado por construccion: las partes suman el monto.
 */
export function buildRegisterPosting(input: {
  chargedTo: ExpenseChargedTo;
  supplierId: string;
  amount: bigint;
  shares: readonly ExpenseSharePart[];
}): ExpensePostingLine[] {
  const debits: ExpensePostingLine[] = expenseHasOwnerShares(input.chargedTo)
    ? input.shares.map((share) => ({
        account: { code: "2.1" as const, personId: share.personId },
        direction: "debit" as const,
        amount: share.amount,
      }))
    : [{ account: { code: "5.2" as const }, direction: "debit" as const, amount: input.amount }];
  return [
    ...debits,
    {
      account: { code: "2.4", personId: input.supplierId },
      direction: "credit",
      amount: input.amount,
    },
  ];
}

/** Cuenta del libro de una caja (`1.1` efectivo, `1.2` banco de terceros, `1.3` banco propio). */
export function cashLedgerCode(
  kind: CashAccountKind,
  custody: CashCustody,
): "1.1" | "1.2" | "1.3" | null {
  const code: LedgerAccountCode | null = ledgerCodeForCashAccount(kind, custody);
  return code === "1.1" || code === "1.2" || code === "1.3" ? code : null;
}

/** Asiento de pago (L19-09): Debe `2.4` del proveedor, Haber la caja. */
export function buildPayPosting(input: {
  supplierId: string;
  amount: bigint;
  cash: { code: "1.1" | "1.2" | "1.3"; cashAccountId: string };
}): ExpensePostingLine[] {
  return [
    {
      account: { code: "2.4", personId: input.supplierId },
      direction: "debit",
      amount: input.amount,
    },
    {
      account: { code: input.cash.code, cashAccountId: input.cash.cashAccountId },
      direction: "credit",
      amount: input.amount,
    },
  ];
}

/**
 * Periodo de la «proxima cuota» del contrato (L19-03, L15-15): el primero, desde el primer periodo con cuota y hasta el mes del fin o
 * la rescision, que todavia no tiene una cuota no anulada. La generacion de cuotas lo convierte en una linea `charge`. `null` si el
 * contrato todavia no tiene primer periodo o ya tiene cuota en todos sus periodos (no queda donde reintegrar).
 */
export function nextReimbursementPeriod(input: {
  firstInstallmentPeriod: string | null;
  endDate: string;
  terminatedOn: string | null;
  existingPeriods: readonly string[];
}): string | null {
  if (input.firstInstallmentPeriod === null) return null;
  const [period] = installmentPeriodsDue({
    firstInstallmentPeriod: input.firstInstallmentPeriod,
    endDate: input.endDate,
    terminatedOn: input.terminatedOn,
    // Con `today` igual al fin, el limite es el ultimo mes del contrato (o de su rescision).
    today: input.endDate,
    existingPeriods: input.existingPeriods,
    maxPeriods: 1,
  });
  return period ?? null;
}

const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  maintenance: "mantenimiento",
  repair: "reparación",
  taxes: "impuestos",
  utilities: "servicios",
  insurance: "seguro",
  other: "otros",
};

/** Texto de la linea de reintegro (hasta 80 caracteres, sin datos personales: solo la categoria del gasto). */
export function reimbursementDescription(category: ExpenseCategory): string {
  return `Reintegro de gasto (${CATEGORY_LABEL[category]})`;
}
