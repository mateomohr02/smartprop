import {
  planInstallment,
  type InstallmentTemplateInput,
  type PlanInstallmentInput,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import {
  adjustmentBlocksPeriod,
  isOpenAdjustment,
  plannedLinesOf,
  planInstallmentDraft,
  rentAmountForPeriod,
  type AdjustmentGridTerms,
  type AdjustmentState,
} from "./installments.generation.js";

/** Reglas puras de la generacion (L15, D48 O-31 a O-37): ajustes que bloquean, alquiler por periodo, borradores. */

const TEMPLATE_A = "00000000-0000-4000-8000-0000000000a1";
const TEMPLATE_B = "00000000-0000-4000-8000-0000000000b2";
const EXPENSE = "00000000-0000-4000-8000-0000000000e1";

const terms: AdjustmentGridTerms = {
  indexType: "ipc",
  adjustEveryMonths: 3,
  adjustmentAnchor: "2026-01-01",
  firstInstallmentPeriod: "2026-01-01",
  endDate: "2027-12-31",
  terminatedOn: null,
};
const adj = (
  effectivePeriod: string,
  status: AdjustmentState["status"],
  newAmount: number | null = null,
): AdjustmentState => ({ effectivePeriod, status, newAmount });

describe("adjustmentBlocksPeriod (L15-08, D48 O-31, O-33, O-34)", () => {
  it("un periodo fuera de la grilla no se bloquea", () => {
    for (const period of ["2026-01-01", "2026-02-01", "2026-03-01", "2026-05-01"]) {
      expect(adjustmentBlocksPeriod(period, [], terms), period).toBe(false);
    }
  });

  it("el periodo de la grilla sin ajuste todavia espera a `adjustments-prepare`", () => {
    expect(adjustmentBlocksPeriod("2026-04-01", [], terms)).toBe(true);
    expect(adjustmentBlocksPeriod("2026-07-01", [], terms)).toBe(true);
  });

  it("un ajuste abierto (`pending_index` o `proposed`) bloquea su periodo y los posteriores", () => {
    for (const status of ["pending_index", "proposed"] as const) {
      expect(isOpenAdjustment(status)).toBe(true);
      expect(adjustmentBlocksPeriod("2026-04-01", [adj("2026-04-01", status)], terms)).toBe(true);
      expect(adjustmentBlocksPeriod("2026-05-01", [adj("2026-04-01", status)], terms)).toBe(true);
    }
  });

  it("applied, skipped y reverted cuentan como resueltos (O-31)", () => {
    for (const status of ["applied", "skipped", "reverted"] as const) {
      expect(isOpenAdjustment(status)).toBe(false);
      expect(adjustmentBlocksPeriod("2026-04-01", [adj("2026-04-01", status, 1)], terms)).toBe(
        false,
      );
    }
  });

  it("un ajuste abierto de un periodo POSTERIOR no bloquea el anterior", () => {
    expect(adjustmentBlocksPeriod("2026-03-01", [adj("2026-04-01", "pending_index")], terms)).toBe(
      false,
    );
  });

  it("O-33: la grilla anterior al primer periodo con cuota no cuenta; la posterior si", () => {
    const late = { ...terms, firstInstallmentPeriod: "2026-06-01" };
    expect(adjustmentBlocksPeriod("2026-04-01", [], late)).toBe(false);
    expect(adjustmentBlocksPeriod("2026-07-01", [], late)).toBe(true);
  });

  it("sin indice (monto fijo) no hay grilla, y el ancla actualizada mueve la grilla (O-32)", () => {
    expect(
      adjustmentBlocksPeriod("2026-04-01", [], {
        ...terms,
        indexType: "none",
        adjustEveryMonths: null,
      }),
    ).toBe(false);
    const moved = { ...terms, adjustmentAnchor: "2026-04-01" };
    expect(adjustmentBlocksPeriod("2026-04-01", [adj("2026-04-01", "applied", 1)], moved)).toBe(
      false,
    );
    expect(adjustmentBlocksPeriod("2026-07-01", [], moved)).toBe(true);
    expect(adjustmentBlocksPeriod("2026-05-01", [], moved)).toBe(false);
  });

  it("CO-02: el ajuste que caeria despues del fin del contrato no existe, asi que no bloquea; tampoco tras la rescision", () => {
    const co02: AdjustmentGridTerms = {
      indexType: "icl",
      adjustEveryMonths: 12,
      adjustmentAnchor: "2026-03-01",
      firstInstallmentPeriod: "2026-03-01",
      endDate: "2028-02-29",
      terminatedOn: null,
    };
    expect(adjustmentBlocksPeriod("2027-03-01", [], co02)).toBe(true);
    expect(adjustmentBlocksPeriod("2028-02-01", [], co02)).toBe(false);
    expect(adjustmentBlocksPeriod("2028-03-01", [], co02)).toBe(false);
    expect(adjustmentBlocksPeriod("2027-03-01", [], { ...co02, terminatedOn: "2027-01-20" })).toBe(
      false,
    );
  });
});

describe("rentAmountForPeriod", () => {
  it("usa el ultimo ajuste aplicado que no pase del periodo; los demas estados no cambian el alquiler", () => {
    const list = [
      adj("2026-04-01", "applied", 42_447_200),
      adj("2026-07-01", "applied", 45_177_600),
      adj("2026-10-01", "reverted", 99),
      adj("2027-01-01", "skipped"),
      adj("2027-04-01", "proposed", 1),
    ];
    expect(rentAmountForPeriod("2026-03-01", 40_000_000, list)).toBe(40_000_000);
    expect(rentAmountForPeriod("2026-04-01", 40_000_000, list)).toBe(42_447_200);
    expect(rentAmountForPeriod("2026-06-01", 40_000_000, list)).toBe(42_447_200);
    expect(rentAmountForPeriod("2026-07-01", 40_000_000, list)).toBe(45_177_600);
    expect(rentAmountForPeriod("2027-05-01", 40_000_000, list)).toBe(45_177_600);
    // El orden de la lista no importa.
    expect(rentAmountForPeriod("2026-08-01", 40_000_000, [...list].reverse())).toBe(45_177_600);
  });
});

const template = (
  over: Partial<InstallmentTemplateInput> & Pick<InstallmentTemplateInput, "id" | "kind">,
): InstallmentTemplateInput => ({
  description: "Cargo",
  amount: 1_000,
  fromPeriod: "2026-01-01",
  toPeriod: null,
  ...over,
});
const baseInput = (over: Partial<PlanInstallmentInput> = {}): PlanInstallmentInput => ({
  periodMonth: "2026-03-01",
  dueDay: 10,
  rentAmount: 100_000,
  startDate: "2026-01-01",
  endDate: "2027-12-31",
  terminatedOn: null,
  templates: [],
  ...over,
});

describe("planInstallmentDraft", () => {
  it("con total >= 1 es exactamente `planInstallment` (y sin reintegros)", () => {
    const input = baseInput({
      templates: [
        template({ id: TEMPLATE_A, kind: "expenses", amount: 5_000 }),
        template({ id: TEMPLATE_B, kind: "discount", amount: 2_000 }),
      ],
    });
    const plan = planInstallmentDraft(input);
    const canonical = planInstallment(input);
    expect({ ...plan, reimbursements: undefined }).toEqual({
      ...canonical,
      reimbursements: undefined,
    });
    expect(plan.status).toBe("issued");
    expect(plan.totalAmount).toBe(103_000);
    expect(plan.reimbursements).toEqual([null, null, null]);
  });

  it("las lineas de apoyo (`plannedLinesOf`) son las mismas que arma `planInstallment`", () => {
    const input = baseInput({
      startDate: "2026-03-15", // periodo parcial: alquiler sin monto
      templates: [
        template({ id: TEMPLATE_A, kind: "charge", amount: 700 }),
        template({ id: TEMPLATE_B, kind: "utilities", amount: null, description: "Luz" }),
        template({
          id: "00000000-0000-4000-8000-0000000000c3",
          kind: "discount",
          amount: 300,
          fromPeriod: "2026-05-01",
        }),
      ],
    });
    expect(plannedLinesOf(input)).toEqual(planInstallment(input).lines);
    const full = baseInput({
      templates: [
        template({ id: TEMPLATE_A, kind: "discount", amount: 300 }),
        template({ id: TEMPLATE_B, kind: "expenses", amount: 900 }),
        template({
          id: "00000000-0000-4000-8000-0000000000c3",
          kind: "charge",
          amount: 50,
          toPeriod: "2026-02-01",
        }),
      ],
    });
    expect(plannedLinesOf(full)).toEqual(planInstallment(full).lines);
  });

  it("D48 O-37: el total negativo es un borrador `negative_total` con el total provisional y las lineas", () => {
    const plan = planInstallmentDraft(
      baseInput({ templates: [template({ id: TEMPLATE_A, kind: "discount", amount: 150_000 })] }),
    );
    expect(plan).toMatchObject({
      status: "draft",
      reviewReason: "negative_total",
      totalAmount: -50_000,
    });
    expect(plan.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["rent", 100_000],
      ["discount", -150_000],
    ]);
  });

  it("el total cero tampoco se emite (la base exige >= 1): `negative_total`", () => {
    const plan = planInstallmentDraft(
      baseInput({ templates: [template({ id: TEMPLATE_A, kind: "discount", amount: 100_000 })] }),
    );
    expect(plan).toMatchObject({ status: "draft", reviewReason: "negative_total", totalAmount: 0 });
  });

  it("el motivo `partial_period` gana sobre un total negativo y sobre un monto variable (el alquiler falta cargarlo)", () => {
    const plan = planInstallmentDraft(
      baseInput({
        startDate: "2026-03-15",
        templates: [
          template({ id: TEMPLATE_A, kind: "discount", amount: 5_000 }),
          template({ id: TEMPLATE_B, kind: "expenses", amount: null }),
        ],
      }),
    );
    expect(plan).toMatchObject({
      status: "draft",
      reviewReason: "partial_period",
      totalAmount: -5_000,
    });
    expect(plan.lines[0]).toMatchObject({ kind: "rent", amount: null });
  });

  it("monto variable con el resto positivo: `variable_amount`; variable y total <= 0: tambien (no `negative_total`)", () => {
    expect(
      planInstallmentDraft(
        baseInput({ templates: [template({ id: TEMPLATE_A, kind: "expenses", amount: null })] }),
      ),
    ).toMatchObject({ status: "draft", reviewReason: "variable_amount", totalAmount: 100_000 });
    expect(
      planInstallmentDraft(
        baseInput({
          templates: [
            template({ id: TEMPLATE_A, kind: "expenses", amount: null }),
            template({ id: TEMPLATE_B, kind: "discount", amount: 120_000 }),
          ],
        }),
      ),
    ).toMatchObject({ status: "draft", reviewReason: "variable_amount", totalAmount: -20_000 });
  });

  it("L15-15: el reintegro de un gasto viaja del cargo programado a su linea, en el orden de las lineas", () => {
    const plan = planInstallmentDraft(
      baseInput({
        templates: [
          template({
            id: TEMPLATE_A,
            kind: "charge",
            amount: 4_000,
            fromPeriod: "2026-03-01",
            toPeriod: "2026-03-01",
          }),
          template({ id: TEMPLATE_B, kind: "expenses", amount: 800 }),
        ],
      }),
      new Map([[TEMPLATE_A, EXPENSE]]),
    );
    expect(plan.lines.map((l) => l.kind)).toEqual(["rent", "expenses", "charge"]);
    expect(plan.reimbursements).toEqual([null, null, EXPENSE]);
  });

  it("L15-11: vencimiento del 28 en un febrero de 28 dias", () => {
    expect(planInstallmentDraft(baseInput({ periodMonth: "2026-02-01", dueDay: 28 })).dueDate).toBe(
      "2026-02-28",
    );
  });

  it("un alquiler invalido es un error de datos (el job lo registra y sigue con los demas)", () => {
    expect(() => planInstallmentDraft(baseInput({ rentAmount: 0 }))).toThrow(RangeError);
  });
});
