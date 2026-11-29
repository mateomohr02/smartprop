import { describe, expect, it } from "vitest";
import {
  formatPeriod,
  MAX_LABEL_LENGTH,
  statementLineLabel,
  type StatementLabelContext,
  type StatementLabelLine,
} from "./statements.labels.js";

/** Etiquetas de las filas de las cuentas corrientes (GM4-07, FUN-32). Funcion pura: cada rama de cada movimiento. */

const INSTALLMENT = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const PAYMENT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

const context = (over: Partial<StatementLabelContext> = {}): StatementLabelContext => ({
  installmentPeriods: new Map([[INSTALLMENT, "2026-08-01"]]),
  receipts: new Map([[PAYMENT, "R 0001-00000123"]]),
  ownerShares: new Map(),
  ...over,
});

const line = (over: Partial<StatementLabelLine>): StatementLabelLine => ({
  kind: "lease_payment",
  source: { type: "lease_payment", id: PAYMENT },
  direction: "credit",
  ...over,
});

describe("formatPeriod", () => {
  it("YYYY-MM-DD -> MM/YYYY", () => {
    expect(formatPeriod("2026-08-01")).toBe("08/2026");
    expect(formatPeriod("2027-12-01")).toBe("12/2027");
  });
  it("un dato ausente o mal formado no inventa un periodo", () => {
    expect(formatPeriod(undefined)).toBeNull();
    expect(formatPeriod("agosto")).toBeNull();
  });
});

describe("cuenta corriente del inquilino (1.4)", () => {
  it("la cuota emitida: «Cuota 08/2026»", () => {
    const label = statementLineLabel(
      line({ kind: "installment_issue", source: { type: "installment", id: INSTALLMENT } }),
      "1.4",
      context(),
    );
    expect(label).toBe("Cuota 08/2026");
  });

  it("el cobro (Haber): «Cobro R 0001-00000123»", () => {
    expect(statementLineLabel(line({ direction: "credit" }), "1.4", context())).toBe(
      "Cobro R 0001-00000123",
    );
  });

  it("el punitorio del cobro (Debe): «Punitorios del cobro R ...»", () => {
    expect(statementLineLabel(line({ direction: "debit" }), "1.4", context())).toBe(
      "Punitorios del cobro R 0001-00000123",
    );
  });

  it("reversa de un cobro (el lado se invierte): Debe = reversa del cobro; Haber = reversa de punitorios", () => {
    const reversal = { kind: "reversal" as const };
    expect(statementLineLabel(line({ ...reversal, direction: "debit" }), "1.4", context())).toBe(
      "Reversa del cobro R 0001-00000123",
    );
    expect(statementLineLabel(line({ ...reversal, direction: "credit" }), "1.4", context())).toBe(
      "Reversa de punitorios del cobro R 0001-00000123",
    );
  });

  it("reversa de una cuota emitida", () => {
    expect(
      statementLineLabel(
        line({
          kind: "reversal",
          source: { type: "installment", id: INSTALLMENT },
          direction: "credit",
        }),
        "1.4",
        context(),
      ),
    ).toBe("Reversa de la cuota 08/2026");
  });

  it("sin dato de la cuota o del recibo, la etiqueta sigue siendo clara y nunca queda vacia", () => {
    const empty = context({ installmentPeriods: new Map(), receipts: new Map() });
    expect(
      statementLineLabel(
        line({ kind: "installment_issue", source: { type: "installment", id: OTHER } }),
        "1.4",
        empty,
      ),
    ).toBe("Cuota");
    expect(statementLineLabel(line({ direction: "credit" }), "1.4", empty)).toBe("Cobro");
    expect(statementLineLabel(line({ direction: "debit" }), "1.4", empty)).toBe(
      "Punitorios del cobro",
    );
  });
});

describe("cuenta corriente del propietario (2.1 y 2.2)", () => {
  it("2.2: el cobro baja la renta devengada, sin detalle de honorarios", () => {
    const shares = new Map([[PAYMENT, { hasFee: true, hasLateFee: true }]]);
    expect(
      statementLineLabel(line({ direction: "debit" }), "2.2", context({ ownerShares: shares })),
    ).toBe("Cobro R 0001-00000123");
  });

  it("2.2: la cuota emitida devenga la renta", () => {
    expect(
      statementLineLabel(
        line({ kind: "installment_issue", source: { type: "installment", id: INSTALLMENT } }),
        "2.2",
        context(),
      ),
    ).toBe("Cuota 08/2026");
  });

  it("2.1: neto de honorarios cuando la inmobiliaria retuvo", () => {
    const shares = new Map([[PAYMENT, { hasFee: true, hasLateFee: false }]]);
    expect(statementLineLabel(line({}), "2.1", context({ ownerShares: shares }))).toBe(
      "Cobro R 0001-00000123 (neto de honorarios)",
    );
  });

  it("2.1: con punitorios del propietario y neto de honorarios (una sola partida, O-44)", () => {
    const shares = new Map([[PAYMENT, { hasFee: true, hasLateFee: true }]]);
    expect(statementLineLabel(line({}), "2.1", context({ ownerShares: shares }))).toBe(
      "Cobro R 0001-00000123 (con punitorios, neto de honorarios)",
    );
  });

  it("2.1: sin honorarios ni punitorios queda el cobro a secas", () => {
    const shares = new Map([[PAYMENT, { hasFee: false, hasLateFee: false }]]);
    expect(statementLineLabel(line({}), "2.1", context({ ownerShares: shares }))).toBe(
      "Cobro R 0001-00000123",
    );
  });

  it("2.1: la reversa conserva el detalle y dice «Reversa del cobro»", () => {
    const shares = new Map([[PAYMENT, { hasFee: true, hasLateFee: false }]]);
    expect(
      statementLineLabel(
        line({ kind: "reversal", direction: "debit" }),
        "2.1",
        context({ ownerShares: shares }),
      ),
    ).toBe("Reversa del cobro R 0001-00000123 (neto de honorarios)");
  });
});

describe("otros origenes del libro", () => {
  const cases: [StatementLabelLine["kind"], StatementLabelLine["source"]["type"], string][] = [
    ["deposit_received", "lease_contract", "Depósito en garantía"],
    ["deposit_returned", "lease_contract", "Devolución del depósito"],
    ["opening_balance", "import_job", "Saldo inicial"],
    ["settlement_payment", "owner_settlement", "Liquidación"],
    ["expense_register", "expense", "Gasto"],
    ["expense_payment", "expense", "Pago de gasto"],
    ["cash_transfer", "cash_transfer", "Traspaso"],
  ];
  for (const [kind, type, expected] of cases) {
    it(`${kind} -> «${expected}»`, () => {
      expect(
        statementLineLabel(line({ kind, source: { type, id: OTHER } }), "2.1", context()),
      ).toBe(expected);
    });
  }

  it("la reversa de un pago de liquidacion", () => {
    expect(
      statementLineLabel(
        line({ kind: "reversal", source: { type: "owner_settlement", id: OTHER } }),
        "2.1",
        context(),
      ),
    ).toBe("Reversa de la liquidación");
  });

  it("ninguna etiqueta supera el maximo del contrato", () => {
    const long = context({ receipts: new Map([[PAYMENT, "R ".padEnd(300, "9")]]) });
    expect(statementLineLabel(line({}), "1.4", long).length).toBeLessThanOrEqual(MAX_LABEL_LENGTH);
  });
});
