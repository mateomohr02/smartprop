import {
  MAX_LEDGER_ENTRIES,
  computeOpeningBalances,
  type CashCustody,
  type LedgerAccountCode,
  type ManagementCurrency,
  type OpeningBalanceDto,
} from "@smartprop/shared";
import { ImportApplyError } from "./management-imports.errors.js";

/**
 * Asientos de apertura de una importacion (L20-14, O-70, O-71), como funcion PURA: de los saldos que la planilla trae arma, por moneda,
 * los movimientos del asiento `opening_balance` contra `3.1 Patrimonio`, y verifica que lo que se asienta coincide con lo que la vista
 * previa mostro (`computeOpeningBalances` de `packages/shared`, la misma funcion que usa `computeImportOpening`).
 *
 *  - saldo de un propietario: Haber `2.1` de la persona;
 *  - deposito en garantia: Haber `2.3` del contrato;
 *  - caja o banco: Debe `1.1`, `1.2` o `1.3` (segun clase y custodia) de la caja, por su saldo;
 *  - la diferencia: `3.1`. Haber si hay mas activo que pasivo (`equity > 0`); Debe si no.
 *  - las cuotas adeudadas NO entran: nacen con el asiento A de cada cuota (Debe `1.4`, Haber `2.2`) y no mueven `3.1`.
 *  - O-77: un asiento admite hasta `MAX_LEDGER_ENTRIES` movimientos (O-22). Los de una moneda se reparten en asientos de hasta
 *    `MAX_LEDGER_ENTRIES - 1` saldos mas su propia linea de `3.1`, cada uno balanceado por si solo; la suma de sus lineas de `3.1`
 *    es la diferencia que mostro la vista previa (`transactions`).
 *
 * Los importes entran como enteros en la unidad minima; los movimientos salen como `bigint`. Un movimiento en cero se omite (un movimiento
 * es >= 1 por el CHECK de la base): una caja con saldo cero se crea igual pero no lleva movimiento.
 */

export type OpeningAccountRef =
  | { code: "2.1"; personId: string }
  | { code: "2.3"; contractId: string }
  | { code: "1.1" | "1.2" | "1.3"; cashAccountId: string }
  | { code: "3.1" };

export interface OpeningLine {
  account: OpeningAccountRef;
  direction: "debit" | "credit";
  amount: bigint;
}

/** Los saldos de la planilla ya resueltos contra lo que se creo (ids de personas, contratos y cajas). */
export interface OpeningPlanInput {
  /** Cuotas adeudadas (solo para el calculo de la vista previa: el asiento de cada una lo emite el servicio de cuotas). */
  installments: readonly { currency: ManagementCurrency; amount: number }[];
  owners: readonly { currency: ManagementCurrency; personId: string; amount: number }[];
  deposits: readonly { currency: ManagementCurrency; contractId: string; amount: number }[];
  cash: readonly {
    currency: ManagementCurrency;
    custody: CashCustody;
    ledgerCode: Extract<LedgerAccountCode, "1.1" | "1.2" | "1.3">;
    cashAccountId: string;
    amount: number;
  }[];
}

export interface OpeningPlan {
  currency: ManagementCurrency;
  /** Lo que la vista previa muestra de esta moneda (mismos totales). */
  balance: OpeningBalanceDto;
  /** Todos los movimientos de la moneda, con UNA linea de `3.1` por el total (puede ser vacio: una moneda solo con cuotas). */
  lines: OpeningLine[];
  /** Los mismos saldos repartidos en asientos de hasta `MAX_LEDGER_ENTRIES` movimientos, cada uno balanceado contra `3.1` (O-77). */
  transactions: OpeningLine[][];
}

const sum = (values: readonly bigint[]): bigint => values.reduce((acc, v) => acc + v, 0n);

/**
 * Un plan por moneda con saldos. Lanza `ImportApplyError('OPENING_UNBALANCED')` si lo que se asentaria no coincide con los totales de la
 * vista previa o no balancea (no deberia pasar: es la red de seguridad antes de escribir en el libro).
 */
export function planOpeningEntries(input: OpeningPlanInput): OpeningPlan[] {
  let balances: OpeningBalanceDto[];
  try {
    balances = computeOpeningBalances({
      installments: input.installments,
      ownerBalances: input.owners,
      deposits: input.deposits,
      cashAccounts: input.cash,
    });
  } catch (error) {
    if (error instanceof RangeError) throw new ImportApplyError("AMOUNT_LIMIT_EXCEEDED");
    throw error;
  }

  return balances.map((balance) => {
    const currency = balance.currency;
    const lines: OpeningLine[] = [];
    for (const owner of input.owners.filter((o) => o.currency === currency && o.amount > 0)) {
      lines.push({
        account: { code: "2.1", personId: owner.personId },
        direction: "credit",
        amount: BigInt(owner.amount),
      });
    }
    for (const deposit of input.deposits.filter((d) => d.currency === currency && d.amount > 0)) {
      lines.push({
        account: { code: "2.3", contractId: deposit.contractId },
        direction: "credit",
        amount: BigInt(deposit.amount),
      });
    }
    for (const cash of input.cash.filter((c) => c.currency === currency && c.amount > 0)) {
      lines.push({
        account: { code: cash.ledgerCode, cashAccountId: cash.cashAccountId },
        direction: "debit",
        amount: BigInt(cash.amount),
      });
    }
    const equity = BigInt(balance.equity);
    if (equity !== 0n) {
      lines.push({
        account: { code: "3.1" },
        direction: equity > 0n ? "credit" : "debit",
        amount: equity > 0n ? equity : -equity,
      });
    }
    verifyOpeningPlan(balance, lines);
    const transactions = splitOpeningLines(lines);
    verifyOpeningTransactions(balance, transactions);
    return { currency, balance, lines, transactions };
  });
}

/**
 * Reparte los saldos de una moneda (todo menos la linea de `3.1`) en asientos de hasta `maxEntries` movimientos: cada uno lleva hasta
 * `maxEntries - 1` saldos mas su linea de `3.1` por la diferencia de ese grupo (Haber si hay mas Debe que Haber, Debe si no; ninguna si
 * ya balancea). El orden de los saldos se conserva, asi que el reparto es determinista (un reintento arma los mismos asientos).
 */
export function splitOpeningLines(
  lines: readonly OpeningLine[],
  maxEntries: number = MAX_LEDGER_ENTRIES,
): OpeningLine[][] {
  const balances = lines.filter((l) => l.account.code !== "3.1");
  const size = maxEntries - 1;
  const transactions: OpeningLine[][] = [];
  for (let from = 0; from < balances.length; from += size) {
    const group = balances.slice(from, from + size);
    const net =
      sum(group.filter((l) => l.direction === "debit").map((l) => l.amount)) -
      sum(group.filter((l) => l.direction === "credit").map((l) => l.amount));
    transactions.push(
      net === 0n
        ? group
        : [
            ...group,
            {
              account: { code: "3.1" },
              direction: net > 0n ? "credit" : "debit",
              amount: net > 0n ? net : -net,
            },
          ],
    );
  }
  return transactions;
}

/** Cada asiento balancea y no pasa del tope de movimientos, y la suma de sus `3.1` es el patrimonio de la vista previa. */
export function verifyOpeningTransactions(
  balance: OpeningBalanceDto,
  transactions: readonly (readonly OpeningLine[])[],
): void {
  let equity = 0n;
  for (const lines of transactions) {
    const debits = sum(lines.filter((l) => l.direction === "debit").map((l) => l.amount));
    const credits = sum(lines.filter((l) => l.direction === "credit").map((l) => l.amount));
    if (debits !== credits || lines.length < 2 || lines.length > MAX_LEDGER_ENTRIES) {
      throw new ImportApplyError("OPENING_UNBALANCED");
    }
    for (const line of lines.filter((l) => l.account.code === "3.1")) {
      equity += line.direction === "credit" ? line.amount : -line.amount;
    }
  }
  if (equity !== BigInt(balance.equity)) throw new ImportApplyError("OPENING_UNBALANCED");
}

/** Lo que se asienta coincide con la vista previa y el asiento balancea (Σ Debe = Σ Haber) por moneda. */
export function verifyOpeningPlan(balance: OpeningBalanceDto, lines: readonly OpeningLine[]): void {
  const total = (code: string, direction: "debit" | "credit"): bigint =>
    sum(
      lines
        .filter((l) => l.account.code === code && l.direction === direction)
        .map((l) => l.amount),
    );
  const debits = sum(lines.filter((l) => l.direction === "debit").map((l) => l.amount));
  const credits = sum(lines.filter((l) => l.direction === "credit").map((l) => l.amount));
  const cashDebits = total("1.1", "debit") + total("1.2", "debit") + total("1.3", "debit");
  const equity = BigInt(balance.equity);
  const equityLine = equity > 0n ? total("3.1", "credit") : total("3.1", "debit");
  const ok =
    debits === credits &&
    total("2.1", "credit") === BigInt(balance.ownerPayable) &&
    total("2.3", "credit") === BigInt(balance.deposits) &&
    cashDebits === BigInt(balance.thirdPartyCash) + BigInt(balance.ownCash) &&
    equityLine === (equity > 0n ? equity : -equity);
  if (!ok) throw new ImportApplyError("OPENING_UNBALANCED");
}
