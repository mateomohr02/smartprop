import { z } from "zod";
import type { CashCustody } from "../../enums/management/ledger-cash-account.enum.js";
import {
  MANAGEMENT_CURRENCIES,
  ManagementCurrencySchema,
  type ManagementCurrency,
} from "../../enums/management/ledger-currency.enum.js";
import {
  ImportWarningCodeSchema,
  type ImportWarningCode,
} from "../../enums/management/import.enums.js";
import { computeCoverage } from "../cash/coverage.js";
import { NonNegativeAmountSchema, SignedAmountSchema, bigIntToAmount } from "../money/amount.js";

/**
 * Los **saldos iniciales** de una importación (L20-14, modelo-datos §8.3.1 y `gestion-inmobiliaria.md` §4). Se
 * asientan por moneda como transacciones `opening_balance` (`import:<jobId>:opening:<moneda>:<n>`, origen `import_job`);
 * como un asiento admite hasta `MAX_LEDGER_ENTRIES` movimientos (O-22), una moneda con muchos saldos se parte en varios
 * asientos (O-77), cada uno balanceado contra `3.1 Patrimonio`, y la suma de sus líneas de `3.1` es la diferencia:
 *
 * - cuota adeudada de un inquilino: débito `1.4` del contrato y crédito `2.2` del propietario (asiento A: la cuota
 *   nace emitida; no mueve el patrimonio);
 * - saldo de un propietario: crédito `2.1`;
 * - depósito en garantía: crédito `2.3` del contrato;
 * - caja o banco: débito `1.1`, `1.2` o `1.3` según su clase y custodia;
 * - la diferencia: `3.1`. Crédito si hay más activo que pasivo (`equity > 0`); débito si no.
 *
 * Esta función calcula esos totales **por moneda** para la vista previa y para que el worker verifique, antes de
 * confirmar la transacción, que lo que asienta coincide con lo que se mostró. Funciones puras sobre importes en
 * la unidad mínima; la API resuelve la moneda de cada cuota y de cada depósito (es la de su contrato).
 */

export interface OpeningInput {
  /** Cuotas adeudadas, ya con la moneda de su contrato. */
  readonly installments: readonly { currency: ManagementCurrency; amount: number }[];
  /** Saldos de propietarios (`2.1`), uno por propietario y moneda. */
  readonly ownerBalances: readonly { currency: ManagementCurrency; amount: number }[];
  /** Depósitos en garantía (`2.3`), con la moneda del contrato. */
  readonly deposits: readonly { currency: ManagementCurrency; amount: number }[];
  /** Cajas y bancos con su saldo. */
  readonly cashAccounts: readonly {
    currency: ManagementCurrency;
    custody: CashCustody;
    amount: number;
  }[];
}

/** Lo que la vista previa muestra de una moneda: los totales por cuenta y la diferencia que va a `3.1`. */
export const OpeningBalanceDtoSchema = z.strictObject({
  currency: ManagementCurrencySchema,
  /** Cajas y bancos de terceros (`1.2`, y el efectivo de terceros de `1.1`). */
  thirdPartyCash: NonNegativeAmountSchema,
  /** Cajas y bancos propios. */
  ownCash: NonNegativeAmountSchema,
  /** Cuotas adeudadas por inquilinos (`1.4`; se acreditan a `2.2`). */
  lesseeReceivable: NonNegativeAmountSchema,
  /** Saldos a pagar a propietarios (`2.1`). */
  ownerPayable: NonNegativeAmountSchema,
  /** Depósitos en garantía (`2.3`). */
  deposits: NonNegativeAmountSchema,
  /** Diferencia a `3.1`: positivo = se acredita (hay más activo que pasivo), negativo = se debita. */
  equity: SignedAmountSchema,
  /** Cobertura de terceros (INV-07): `thirdPartyCash − (ownerPayable + deposits)`. Negativo = déficit. */
  coverageSurplus: SignedAmountSchema,
  warnings: z.array(ImportWarningCodeSchema),
});
export type OpeningBalanceDto = z.infer<typeof OpeningBalanceDtoSchema>;

function sum(values: readonly bigint[]): bigint {
  return values.reduce((acc, v) => acc + v, 0n);
}

/**
 * Totales de apertura por moneda, en el orden de `MANAGEMENT_CURRENCIES` y **solo de las monedas con alguna fila**.
 * Lanza `RangeError` si un importe no es un entero seguro no negativo.
 */
export function computeOpeningBalances(input: OpeningInput): OpeningBalanceDto[] {
  const result: OpeningBalanceDto[] = [];
  for (const currency of MANAGEMENT_CURRENCIES) {
    const pick = <T extends { currency: ManagementCurrency; amount: number }>(rows: readonly T[]) =>
      rows
        .filter((r) => r.currency === currency)
        .map((r) => {
          if (!Number.isSafeInteger(r.amount) || r.amount < 0) {
            throw new RangeError("El importe no es válido");
          }
          return { row: r, amount: BigInt(r.amount) };
        });
    const installments = pick(input.installments);
    const owners = pick(input.ownerBalances);
    const deposits = pick(input.deposits);
    const cash = pick(input.cashAccounts);
    if (installments.length + owners.length + deposits.length + cash.length === 0) continue;

    const thirdPartyBalances = cash
      .filter((c) => c.row.custody === "third_party")
      .map((c) => c.amount);
    const ownCash = sum(cash.filter((c) => c.row.custody === "own").map((c) => c.amount));
    const thirdPartyCash = sum(thirdPartyBalances);
    const lesseeReceivable = sum(installments.map((i) => i.amount));
    const ownerPayable = sum(owners.map((o) => o.amount));
    const depositTotal = sum(deposits.map((d) => d.amount));

    // Las cuotas adeudadas se debitan a 1.4 y se acreditan a 2.2: se anulan entre sí y no tocan 3.1.
    const equity = thirdPartyCash + ownCash - ownerPayable - depositTotal;
    const coverage = computeCoverage({
      thirdPartyCashBalances: thirdPartyBalances,
      liabilityBalances: {
        "2.1": owners.map((o) => o.amount),
        "2.3": deposits.map((d) => d.amount),
        "2.4": [],
        "2.7": [],
      },
    });
    const warnings: ImportWarningCode[] = [];
    if (!coverage.covered) warnings.push("OPENING_COVERAGE_DEFICIT");
    if (equity < 0n) warnings.push("OPENING_EQUITY_NEGATIVE");

    result.push({
      currency,
      thirdPartyCash: bigIntToAmount(thirdPartyCash),
      ownCash: bigIntToAmount(ownCash),
      lesseeReceivable: bigIntToAmount(lesseeReceivable),
      ownerPayable: bigIntToAmount(ownerPayable),
      deposits: bigIntToAmount(depositTotal),
      equity: bigIntToAmount(equity),
      coverageSurplus: bigIntToAmount(coverage.surplus),
      warnings,
    });
  }
  return result;
}
