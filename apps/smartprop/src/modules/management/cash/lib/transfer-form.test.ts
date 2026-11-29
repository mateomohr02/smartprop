import { describe, expect, it } from "vitest";
import { cashBoxes, coverageCurrency, deficitCurrency, TODAY } from "../transfer-fixtures";
import {
  accountOptions,
  coverageAdvice,
  evaluateTransferForm,
  fundsFailureText,
  toTransferBody,
  type TransferFormValues,
} from "./transfer-form";

const [bankThird, bankOwn, cashThird, cashOwn, usd] = cashBoxes();

const base: TransferFormValues = {
  kind: "between_accounts",
  fromCashAccountId: bankThird!.id,
  toCashAccountId: cashThird!.id,
  amount: "1.000,00",
  fees: "",
  occurredOn: TODAY,
  reference: "",
};
const context = { accounts: cashBoxes(), today: TODAY };
const fields = (values: TransferFormValues) =>
  evaluateTransferForm(values, context).map((issue) => issue.field);

describe("accountOptions", () => {
  it("un depósito va de efectivo a banco", () => {
    expect(accountOptions(cashBoxes(), "deposit", "from", "").map((a) => a.id)).toEqual([
      cashThird!.id,
      cashOwn!.id,
      // La caja en dólares es de efectivo: se ofrece hasta que se elija el destino.
      usd!.id,
    ]);
    expect(accountOptions(cashBoxes(), "deposit", "to", cashThird!.id).map((a) => a.id)).toEqual([
      bankThird!.id,
    ]);
  });

  it("el retiro de fondos propios va de terceros a propia, en la misma moneda", () => {
    expect(
      accountOptions(cashBoxes(), "own_funds_withdrawal", "from", "").every(
        (a) => a.custody === "third_party",
      ),
    ).toBe(true);
    expect(
      accountOptions(cashBoxes(), "own_funds_withdrawal", "to", bankThird!.id).map((a) => a.id),
    ).toEqual([bankOwn!.id, cashOwn!.id]);
  });

  it("deja afuera las cajas inactivas y la ya elegida del otro lado", () => {
    const accounts = [...cashBoxes().slice(0, 3), { ...cashOwn!, isActive: false }];
    const ids = accountOptions(accounts, "between_accounts", "to", bankThird!.id).map((a) => a.id);
    expect(ids).toEqual([cashThird!.id]);
  });
});

describe("evaluateTransferForm", () => {
  it("un traspaso válido no tiene errores", () => {
    expect(fields(base)).toEqual([]);
  });

  it("exige las dos cajas y que sean distintas", () => {
    expect(fields({ ...base, fromCashAccountId: "", toCashAccountId: "" })).toEqual([
      "fromCashAccountId",
      "toCashAccountId",
    ]);
    expect(fields({ ...base, toCashAccountId: bankThird!.id })).toEqual(["toCashAccountId"]);
  });

  it("rechaza monedas o fondos distintos y un depósito que no va de efectivo a banco", () => {
    expect(fields({ ...base, toCashAccountId: usd!.id })).toEqual(["toCashAccountId"]);
    expect(fields({ ...base, toCashAccountId: bankOwn!.id })).toEqual(["toCashAccountId"]);
    expect(fields({ ...base, kind: "deposit" })).toEqual(["toCashAccountId"]);
  });

  it("el retiro exige terceros → propia y honorarios que no superen el monto", () => {
    const withdrawal = {
      ...base,
      kind: "own_funds_withdrawal" as const,
      toCashAccountId: bankOwn!.id,
    };
    expect(fields(withdrawal)).toEqual([]);
    expect(fields({ ...withdrawal, toCashAccountId: cashThird!.id })).toEqual(["toCashAccountId"]);
    expect(fields({ ...withdrawal, fees: "2.000,00" })).toEqual(["fees"]);
    expect(fields({ ...withdrawal, fees: "abc" })).toEqual(["fees"]);
  });

  it("valida monto, fecha y referencia", () => {
    expect(fields({ ...base, amount: "" })).toEqual(["amount"]);
    expect(fields({ ...base, amount: "0" })).toEqual(["amount"]);
    expect(fields({ ...base, occurredOn: "2026-11-21" })).toEqual(["occurredOn"]);
    expect(fields({ ...base, occurredOn: "mañana" })).toEqual(["occurredOn"]);
    expect(fields({ ...base, reference: "x".repeat(61) })).toEqual(["reference"]);
  });
});

describe("toTransferBody", () => {
  it("arma el cuerpo en centavos con el schema del contrato", () => {
    expect(toTransferBody(base)).toMatchObject({
      kind: "between_accounts",
      amount: 100_000,
      feesRecognizedAmount: 0,
    });
  });

  it("solo el retiro lleva honorarios; en los otros tipos van en cero", () => {
    expect(toTransferBody({ ...base, fees: "500,00" })?.feesRecognizedAmount).toBe(0);
    const withdrawal = {
      ...base,
      kind: "own_funds_withdrawal" as const,
      toCashAccountId: bankOwn!.id,
      fees: "500,00",
    };
    expect(toTransferBody(withdrawal)?.feesRecognizedAmount).toBe(50_000);
  });

  it("devuelve null si algo no cierra", () => {
    expect(toTransferBody({ ...base, amount: "x" })).toBeNull();
    expect(toTransferBody({ ...base, toCashAccountId: base.fromCashAccountId })).toBeNull();
  });
});

describe("coverageAdvice y fundsFailureText (D48 O-61)", () => {
  const body = (amount: number, fees: number) => ({
    kind: "own_funds_withdrawal" as const,
    amount,
    feesRecognizedAmount: fees,
  });

  it("sin aviso si el retiro cabe en lo retirable (CO-03: 3.805,00)", () => {
    expect(coverageAdvice(body(380_500, 300_000), coverageCurrency())).toBeNull();
    expect(coverageAdvice(body(300_000, 300_000), coverageCurrency())).toBeNull();
  });

  it("avisa si los fondos propios retirados superan el excedente", () => {
    expect(coverageAdvice(body(400_000, 300_000), coverageCurrency())).toEqual({
      type: "exceeds",
      max: 380_500,
    });
  });

  it("avisa si los honorarios superan los honorarios por retirar", () => {
    expect(coverageAdvice(body(500_000, 400_000), coverageCurrency())).toEqual({
      type: "fees",
      max: 300_000,
    });
  });

  it("con déficit previo no se retira nada, tampoco honorarios", () => {
    expect(coverageAdvice(body(100_000, 100_000), deficitCurrency())).toEqual({
      type: "deficit",
      deficit: 1_000_000,
    });
  });

  it("no opina de traspasos que no son retiros ni sin cobertura", () => {
    expect(
      coverageAdvice({ kind: "deposit", amount: 1, feesRecognizedAmount: 0 }, deficitCurrency()),
    ).toBeNull();
    expect(coverageAdvice(body(1, 0), null)).toBeNull();
  });

  it("explica el 409 según el caso", () => {
    expect(fundsFailureText(body(100, 100), deficitCurrency(), "ARS")).toContain(
      "con un déficit no se retira nada",
    );
    expect(fundsFailureText(body(400_000, 300_000), coverageCurrency(), "ARS")).toContain(
      "dejaría sin cobertura",
    );
    expect(fundsFailureText(body(1_000, 0), coverageCurrency(), "ARS")).toContain(
      "no tiene saldo suficiente",
    );
    expect(
      fundsFailureText(
        { kind: "between_accounts", amount: 1, feesRecognizedAmount: 0 },
        null,
        "ARS",
      ),
    ).toContain("caja de origen no tiene saldo");
  });
});
