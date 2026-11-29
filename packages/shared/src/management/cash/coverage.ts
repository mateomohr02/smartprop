import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { CashAccountKindSchema } from "../../enums/management/ledger-cash-account.enum.js";
import { SignedAmountSchema } from "../money/amount.js";

/**
 * Cobertura de los fondos de terceros (INV-07, D48 O-18, SEC-40). Es el control propio de la v1:
 *
 *   saldo de las cajas de custodia `third_party`  ≥  Σ de los saldos **positivos** de `2.1`, `2.3`, `2.4` y `2.7`.
 *
 * Funciones **puras** sobre `bigint` (centavos), una moneda por vez. La API lee los saldos del libro (`LedgerBalance`)
 * y llama a estas funciones; el panel muestra el resultado. Ninguna operación (traspaso, pago de gasto, pago de
 * liquidación) puede dejar el excedente negativo; una reversa sí, y entonces se levanta la alerta `coverage_deficit`.
 */

/** Cuentas de pasivo que la cobertura debe respaldar con efectivo o banco de terceros. */
export const COVERAGE_LIABILITY_CODES = ["2.1", "2.3", "2.4", "2.7"] as const;
export type CoverageLiabilityCode = (typeof COVERAGE_LIABILITY_CODES)[number];

export interface CoverageInput {
  /** Saldo de **cada** caja de custodia `third_party` de la moneda (puede ser negativo tras una reversa). */
  readonly thirdPartyCashBalances: readonly bigint[];
  /**
   * Saldo de **cada sub-cuenta** de cada pasivo (un propietario en `2.1`, un contrato en `2.3`, un proveedor en
   * `2.4`, la única `2.7`). Solo cuenta la parte positiva de cada una: el saldo negativo de un propietario (que le
   * debe a la inmobiliaria) no libera fondos de otro.
   */
  readonly liabilityBalances: Readonly<Record<CoverageLiabilityCode, readonly bigint[]>>;
}

export interface CoverageResult {
  /** Σ de las cajas de terceros. */
  readonly thirdPartyCash: bigint;
  /** Σ de las partes positivas, por cuenta. */
  readonly liabilities: Readonly<Record<CoverageLiabilityCode, bigint>>;
  readonly liabilitiesTotal: bigint;
  /** `thirdPartyCash − liabilitiesTotal`. Negativo = faltan fondos de terceros. */
  readonly surplus: bigint;
  /** `true` si `surplus ≥ 0` (INV-07 se cumple). */
  readonly covered: boolean;
  /** `max(0, −surplus)`: lo que falta para cubrir a los terceros. */
  readonly deficit: bigint;
  /** Honorarios por retirar (`2.7`, parte positiva): reconocidos como ingreso recién al retirarlos. */
  readonly feesToWithdraw: bigint;
  /**
   * Fondos propios que están en cajas de terceros sin ser honorarios por retirar (punitorios de la inmobiliaria
   * ya reconocidos en `4.4`, intereses): `max(0, surplus)`.
   */
  readonly ownFundsInCash: bigint;
  /**
   * Lo máximo que se puede retirar a una caja propia (asiento E) sin dejar sin cobertura a los terceros: los
   * honorarios por retirar más los fondos propios en caja. **Cero si ya hay déficit.**
   */
  readonly withdrawable: bigint;
}

function sum(values: readonly bigint[]): bigint {
  return values.reduce((acc, v) => acc + v, 0n);
}

function positivePart(values: readonly bigint[]): bigint {
  return values.reduce((acc, v) => (v > 0n ? acc + v : acc), 0n);
}

/**
 * Calcula la cobertura de una moneda. Con CO-03 antes del retiro: banco de terceros 50.805.000, `2.1` 47.000.000 y
 * `2.7` 3.000.000 → excedente 805.000, honorarios 3.000.000, **retirable 3.805.000**.
 */
export function computeCoverage(input: CoverageInput): CoverageResult {
  const liabilities = {
    "2.1": positivePart(input.liabilityBalances["2.1"]),
    "2.3": positivePart(input.liabilityBalances["2.3"]),
    "2.4": positivePart(input.liabilityBalances["2.4"]),
    "2.7": positivePart(input.liabilityBalances["2.7"]),
  } as const;
  const liabilitiesTotal =
    liabilities["2.1"] + liabilities["2.3"] + liabilities["2.4"] + liabilities["2.7"];
  const thirdPartyCash = sum(input.thirdPartyCashBalances);
  const surplus = thirdPartyCash - liabilitiesTotal;
  const covered = surplus >= 0n;
  const feesToWithdraw = liabilities["2.7"];
  return {
    thirdPartyCash,
    liabilities,
    liabilitiesTotal,
    surplus,
    covered,
    deficit: covered ? 0n : -surplus,
    feesToWithdraw,
    ownFundsInCash: covered ? surplus : 0n,
    withdrawable: covered ? feesToWithdraw + surplus : 0n,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------------------------------------------

/** Caja de terceros con su saldo, dentro de la cobertura. */
export const CoverageCashAccountDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: CashAccountKindSchema,
  custody: z.literal("third_party"),
  balance: SignedAmountSchema,
});
export type CoverageCashAccountDto = z.infer<typeof CoverageCashAccountDtoSchema>;

/** Pasivo de terceros por cuenta del plan (parte positiva de sus sub-cuentas). */
export const CoverageLiabilityDtoSchema = z.object({
  code: z.enum(COVERAGE_LIABILITY_CODES, "La cuenta del plan no es válida"),
  amount: SignedAmountSchema.refine((v) => v >= 0, "Un pasivo cubierto no es negativo"),
});
export type CoverageLiabilityDto = z.infer<typeof CoverageLiabilityDtoSchema>;

/** Cobertura de una moneda. Los totales deben salir de las cajas y de los pasivos. */
export const CoverageCurrencyDtoSchema = z
  .object({
    currency: ManagementCurrencySchema,
    /** Cajas de custodia `third_party` de la moneda. */
    cashAccounts: z.array(CoverageCashAccountDtoSchema),
    thirdPartyCash: SignedAmountSchema,
    /** Pasivos por cuenta, siempre en el orden `2.1`, `2.3`, `2.4`, `2.7`. */
    liabilities: z.array(CoverageLiabilityDtoSchema).length(COVERAGE_LIABILITY_CODES.length),
    liabilitiesTotal: SignedAmountSchema,
    /** `thirdPartyCash − liabilitiesTotal`. */
    surplus: SignedAmountSchema,
    covered: z.boolean(),
    deficit: SignedAmountSchema,
    /** Honorarios por retirar (`2.7`). */
    feesToWithdraw: SignedAmountSchema,
    /** Fondos propios en cajas de terceros que no son honorarios por retirar. */
    ownFundsInCash: SignedAmountSchema,
    /** Máximo para un retiro de fondos propios (honorarios + fondos propios en caja); 0 con déficit. */
    withdrawable: SignedAmountSchema,
  })
  .superRefine((v, ctx) => {
    const cash = v.cashAccounts.reduce((acc, a) => acc + a.balance, 0);
    if (cash !== v.thirdPartyCash) {
      ctx.addIssue({
        code: "custom",
        path: ["thirdPartyCash"],
        message: "El total de terceros debe ser la suma de sus cajas",
      });
    }
    const codes = v.liabilities.map((l) => l.code).join(",");
    if (codes !== COVERAGE_LIABILITY_CODES.join(",")) {
      ctx.addIssue({
        code: "custom",
        path: ["liabilities"],
        message: "Los pasivos deben ir en el orden 2.1, 2.3, 2.4 y 2.7",
      });
    }
    const total = v.liabilities.reduce((acc, l) => acc + l.amount, 0);
    if (total !== v.liabilitiesTotal) {
      ctx.addIssue({
        code: "custom",
        path: ["liabilitiesTotal"],
        message: "El total de pasivos debe ser la suma de sus cuentas",
      });
    }
    if (v.surplus !== v.thirdPartyCash - v.liabilitiesTotal) {
      ctx.addIssue({
        code: "custom",
        path: ["surplus"],
        message: "El excedente debe ser los fondos de terceros menos los pasivos",
      });
    }
    if (v.covered !== v.surplus >= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["covered"],
        message: "La cobertura depende de que el excedente no sea negativo",
      });
    }
    if (v.deficit !== (v.surplus < 0 ? -v.surplus : 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["deficit"],
        message: "El déficit debe ser lo que falta para cubrir a los terceros",
      });
    }
    const fees = v.liabilities.find((l) => l.code === "2.7")?.amount ?? 0;
    if (v.feesToWithdraw !== fees) {
      ctx.addIssue({
        code: "custom",
        path: ["feesToWithdraw"],
        message: "Los honorarios por retirar son el pasivo 2.7",
      });
    }
    const ownFunds = v.surplus > 0 ? v.surplus : 0;
    if (v.ownFundsInCash !== ownFunds) {
      ctx.addIssue({
        code: "custom",
        path: ["ownFundsInCash"],
        message: "Los fondos propios en caja son el excedente positivo",
      });
    }
    if (v.withdrawable !== (v.covered ? v.feesToWithdraw + ownFunds : 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["withdrawable"],
        message: "Lo retirable son los honorarios más los fondos propios, o cero con déficit",
      });
    }
  });
export type CoverageCurrencyDto = z.infer<typeof CoverageCurrencyDtoSchema>;

/** `GET /cash/coverage`: la cobertura de cada moneda con cajas de terceros o pasivos, en orden de moneda. */
export const CoverageDtoSchema = z.object({
  currencies: z.array(CoverageCurrencyDtoSchema),
});
export type CoverageDto = z.infer<typeof CoverageDtoSchema>;
