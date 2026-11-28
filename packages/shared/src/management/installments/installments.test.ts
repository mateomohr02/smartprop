import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  MAX_MANAGEMENT_AMOUNT,
  CONTRACT_LINE_KINDS,
  INSTALLMENT_LINE_KINDS,
  InstallmentDetailDtoSchema,
  InstallmentIdParamSchema,
  InstallmentLineDtoSchema,
  InstallmentLineInputSchema,
  InstallmentLinesReplaceSchema,
  InstallmentListQuerySchema,
  InstallmentSummaryDtoSchema,
  MAX_INSTALLMENT_LINES,
  MAX_INSTALLMENT_PERIODS_PER_RUN,
  computeInstallmentTotal,
  deriveInstallmentStatus,
  installmentDaysOverdue,
  installmentDueDate,
  installmentLineKindOrder,
  installmentPeriodsDue,
  isInstallmentOverdue,
  isPartialInstallmentPeriod,
  isTemplateActiveInPeriod,
  isValidInstallmentLineAmount,
  planInstallment,
  signedLineAmount,
  splitInstallmentByOwners,
  type InstallmentTemplateInput,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const U3 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const NOW = "2026-11-27T12:00:00.000Z";

const term = {
  startDate: "2026-01-01",
  endDate: "2027-12-31",
  terminatedOn: null as string | null,
};

describe("líneas de la cuota", () => {
  it("el orden de las líneas es alquiler, expensas, servicios, cargos y descuentos", () => {
    expect([...INSTALLMENT_LINE_KINDS]).toEqual([
      "rent",
      "expenses",
      "utilities",
      "charge",
      "discount",
    ]);
    expect(installmentLineKindOrder("rent")).toBeLessThan(installmentLineKindOrder("expenses"));
    expect(installmentLineKindOrder("charge")).toBeLessThan(installmentLineKindOrder("discount"));
    // Los cargos programados del contrato son las líneas que no son el alquiler.
    expect(INSTALLMENT_LINE_KINDS.filter((k) => k !== "rent")).toEqual([...CONTRACT_LINE_KINDS]);
  });

  it("signo por tipo: el descuento es negativo y los demás positivos (CHECK de la base)", () => {
    expect(isValidInstallmentLineAmount("rent", 1)).toBe(true);
    expect(isValidInstallmentLineAmount("rent", 0)).toBe(false);
    expect(isValidInstallmentLineAmount("rent", -5)).toBe(false);
    expect(isValidInstallmentLineAmount("discount", -1)).toBe(true);
    expect(isValidInstallmentLineAmount("discount", 0)).toBe(false);
    expect(isValidInstallmentLineAmount("discount", 5)).toBe(false);
    expect(isValidInstallmentLineAmount("rent", 1.5)).toBe(false);
    expect(isValidInstallmentLineAmount("rent", 9_000_000_000_000_001)).toBe(false);
    expect(signedLineAmount("discount", 500)).toBe(-500);
    expect(signedLineAmount("expenses", 500)).toBe(500);
    expect(() => signedLineAmount("expenses", 0)).toThrow(RangeError);
  });

  it("el total suma las líneas con signo, descuentos incluidos", () => {
    expect(
      computeInstallmentTotal([
        { amount: 40_000_000 },
        { amount: 3_500_000n },
        { amount: -500_000 },
      ]),
    ).toBe(43_000_000n);
    expect(() => computeInstallmentTotal([{ amount: 1.5 }])).toThrow(RangeError);
  });

  it("InstallmentLineInputSchema: válida; el descuento negativo; el alquiler positivo", () => {
    expect(
      InstallmentLineInputSchema.safeParse({ kind: "rent", description: "Alquiler", amount: 100 })
        .success,
    ).toBe(true);
    expect(
      InstallmentLineInputSchema.safeParse({
        kind: "discount",
        description: "Bonificación",
        amount: -100,
        templateId: U1,
        reimbursesExpenseId: null,
      }).success,
    ).toBe(true);
  });

  it("InstallmentLineInputSchema: inválida con monto del signo equivocado, cero, decimal o descripción vacía", () => {
    const positiveDiscount = InstallmentLineInputSchema.safeParse({
      kind: "discount",
      description: "Bonificación",
      amount: 100,
    });
    expect(positiveDiscount.success).toBe(false);
    if (!positiveDiscount.success) {
      expect(positiveDiscount.error.issues[0]?.message).toBe(
        "Un descuento debe ser un monto negativo",
      );
      expect(positiveDiscount.error.issues[0]?.path).toEqual(["amount"]);
    }
    const negativeRent = InstallmentLineInputSchema.safeParse({
      kind: "rent",
      description: "A",
      amount: -5,
    });
    expect(negativeRent.success).toBe(false);
    if (!negativeRent.success) {
      expect(negativeRent.error.issues[0]?.message).toBe(
        "El monto de la línea debe ser mayor a cero",
      );
    }
    expect(
      InstallmentLineInputSchema.safeParse({ kind: "rent", description: "A", amount: 0 }).success,
    ).toBe(false);
    expect(
      InstallmentLineInputSchema.safeParse({ kind: "rent", description: "A", amount: 1.5 }).success,
    ).toBe(false);
    expect(
      InstallmentLineInputSchema.safeParse({ kind: "rent", description: " ", amount: 10 }).success,
    ).toBe(false);
    expect(
      InstallmentLineInputSchema.safeParse({ kind: "other", description: "A", amount: 10 }).success,
    ).toBe(false);
  });

  it("InstallmentLinesReplaceSchema: válida con 1 a 50 líneas y total no negativo", () => {
    const line = { kind: "rent", description: "Alquiler", amount: 40_000_000 };
    expect(InstallmentLinesReplaceSchema.safeParse({ lines: [line] }).success).toBe(true);
    expect(
      InstallmentLinesReplaceSchema.safeParse({
        lines: [line, { kind: "discount", description: "Descuento", amount: -40_000_000 }],
      }).success,
    ).toBe(true); // total 0: la API rechaza emitirla, pero el borrador se guarda
    expect(
      InstallmentLinesReplaceSchema.safeParse({
        lines: Array.from({ length: MAX_INSTALLMENT_LINES }, () => line),
      }).success,
    ).toBe(true);
  });

  it("InstallmentLinesReplaceSchema: inválida sin líneas, con más de 50 o con total negativo (L15-14)", () => {
    const line = { kind: "rent", description: "Alquiler", amount: 100 };
    expect(InstallmentLinesReplaceSchema.safeParse({ lines: [] }).success).toBe(false);
    expect(
      InstallmentLinesReplaceSchema.safeParse({
        lines: Array.from({ length: MAX_INSTALLMENT_LINES + 1 }, () => line),
      }).success,
    ).toBe(false);
    const negative = InstallmentLinesReplaceSchema.safeParse({
      lines: [line, { kind: "discount", description: "Descuento", amount: -101 }],
    });
    expect(negative.success).toBe(false);
    if (!negative.success) {
      expect(negative.error.issues[0]?.message).toBe("El total de la cuota no puede ser negativo");
    }
    expect(InstallmentLinesReplaceSchema.safeParse({}).success).toBe(false);
  });
});

describe("reparto entre propietarios (asiento A, por línea)", () => {
  it("un propietario recibe todo; la suma es siempre el total, sin centavos sueltos", () => {
    expect(
      splitInstallmentByOwners([{ amount: 42_447_200 }], [{ personId: U1, shareBp: 10_000 }]),
    ).toEqual([{ personId: U1, amount: 42_447_200n }]);
    const lines = [{ amount: 1_000_003 }, { amount: 333_333 }, { amount: -100_001 }];
    const owners = [
      { personId: U3, shareBp: 3_333 },
      { personId: U1, shareBp: 3_333 },
      { personId: U2, shareBp: 3_334 },
    ];
    const credits = splitInstallmentByOwners(lines, owners);
    expect(credits.map((c) => c.personId)).toEqual([U1, U2, U3].sort());
    const sum = credits.reduce((s, c) => s + c.amount, 0n);
    expect(sum).toBe(computeInstallmentTotal(lines));
  });

  it("el orden de entrada no cambia el resultado", () => {
    const lines = [{ amount: 1_000_001 }];
    const a = splitInstallmentByOwners(lines, [
      { personId: U1, shareBp: 5_000 },
      { personId: U2, shareBp: 5_000 },
    ]);
    const b = splitInstallmentByOwners(lines, [
      { personId: U2, shareBp: 5_000 },
      { personId: U1, shareBp: 5_000 },
    ]);
    expect(a).toEqual(b);
  });

  it("un propietario con parte mínima puede recibir 0", () => {
    const credits = splitInstallmentByOwners(
      [{ amount: 100 }],
      [
        { personId: U1, shareBp: 1 },
        { personId: U2, shareBp: 9_999 },
      ],
    );
    expect(credits.find((c) => c.personId === U1)?.amount).toBe(0n);
    expect(credits.reduce((s, c) => s + c.amount, 0n)).toBe(100n);
  });

  it("rechaza una línea sin monto, sin propietarios o con porcentajes que no suman 10.000", () => {
    expect(() =>
      splitInstallmentByOwners([{ amount: null }], [{ personId: U1, shareBp: 10_000 }]),
    ).toThrow(RangeError);
    expect(() => splitInstallmentByOwners([{ amount: 10 }], [])).toThrow(RangeError);
    expect(() =>
      splitInstallmentByOwners([{ amount: 10 }], [{ personId: U1, shareBp: 5_000 }]),
    ).toThrow(RangeError);
  });
});

describe("estado y vencimiento (INV-10)", () => {
  it("el estado deriva de lo pagado y el total", () => {
    expect(deriveInstallmentStatus(0, 100)).toBe("issued");
    expect(deriveInstallmentStatus(1, 100)).toBe("partial");
    expect(deriveInstallmentStatus(99n, 100n)).toBe("partial");
    expect(deriveInstallmentStatus(100, 100)).toBe("paid");
    expect(() => deriveInstallmentStatus(101, 100)).toThrow(RangeError);
    expect(() => deriveInstallmentStatus(-1, 100)).toThrow(RangeError);
  });

  it("«vencida» se deduce: issued o partial con dueDate anterior a hoy (el mismo día no)", () => {
    const due = (status: "issued" | "partial" | "paid" | "draft" | "void") => ({
      status,
      dueDate: "2026-04-10",
    });
    expect(isInstallmentOverdue(due("issued"), "2026-04-10")).toBe(false);
    expect(isInstallmentOverdue(due("issued"), "2026-04-11")).toBe(true);
    expect(isInstallmentOverdue(due("partial"), "2026-04-11")).toBe(true);
    expect(isInstallmentOverdue(due("paid"), "2026-12-01")).toBe(false);
    expect(isInstallmentOverdue(due("draft"), "2026-12-01")).toBe(false);
    expect(isInstallmentOverdue(due("void"), "2026-12-01")).toBe(false);
    expect(installmentDaysOverdue(due("issued"), "2026-04-11")).toBe(1);
    expect(installmentDaysOverdue(due("issued"), "2026-05-10")).toBe(30);
    expect(installmentDaysOverdue(due("issued"), "2026-04-10")).toBe(0);
    expect(installmentDaysOverdue(due("paid"), "2026-12-01")).toBe(0);
  });

  it("el vencimiento es el período más dueDay − 1 días y no desborda en febrero (L15-11)", () => {
    expect(installmentDueDate("2026-04-01", 10)).toBe("2026-04-10");
    expect(installmentDueDate("2026-02-01", 28)).toBe("2026-02-28");
    expect(installmentDueDate("2028-02-01", 28)).toBe("2028-02-28");
    expect(installmentDueDate("2026-04-01", 1)).toBe("2026-04-01");
    expect(() => installmentDueDate("2026-04-02", 10)).toThrow(RangeError);
    expect(() => installmentDueDate("2026-04-01", 29)).toThrow(RangeError);
    expect(() => installmentDueDate("2026-04-01", 0)).toThrow(RangeError);
  });
});

describe("installmentPeriodsDue (L15: el mes local, idempotencia y puesta al día)", () => {
  const base = {
    firstInstallmentPeriod: "2026-01-01",
    endDate: "2027-12-31",
    terminatedOn: null as string | null,
    today: "2026-03-31",
    existingPeriods: [] as string[],
  };

  it("la cuota de un mes sale al empezar ese mes local, no antes (L15-05, FUN-16)", () => {
    expect(installmentPeriodsDue({ ...base, today: "2025-12-31" })).toEqual([]);
    expect(installmentPeriodsDue({ ...base, today: "2026-01-01" })).toEqual(["2026-01-01"]);
    expect(installmentPeriodsDue({ ...base, today: "2026-01-31" })).toEqual(["2026-01-01"]);
    expect(installmentPeriodsDue({ ...base, today: "2026-02-01" })).toEqual([
      "2026-01-01",
      "2026-02-01",
    ]);
  });

  it("es idempotente: con las cuotas ya creadas no devuelve nada (L15-04)", () => {
    expect(
      installmentPeriodsDue({
        ...base,
        existingPeriods: ["2026-01-01", "2026-02-01", "2026-03-01"],
      }),
    ).toEqual([]);
    expect(
      installmentPeriodsDue({ ...base, existingPeriods: ["2026-01-01", "2026-03-01"] }),
    ).toEqual(["2026-02-01"]);
  });

  it("tras una caída genera los períodos faltantes en orden, hasta 12 por corrida (L15-10)", () => {
    const due = installmentPeriodsDue({ ...base, today: "2027-12-15" });
    expect(due).toHaveLength(MAX_INSTALLMENT_PERIODS_PER_RUN);
    expect(due[0]).toBe("2026-01-01");
    expect(due[11]).toBe("2026-12-01");
    // La corrida siguiente continúa donde quedó.
    expect(installmentPeriodsDue({ ...base, today: "2027-12-15", existingPeriods: due })[0]).toBe(
      "2027-01-01",
    );
    expect(installmentPeriodsDue({ ...base, today: "2027-12-15", maxPeriods: 2 })).toEqual([
      "2026-01-01",
      "2026-02-01",
    ]);
  });

  it("no pasa del mes del fin del contrato (L15-12) ni del mes de la rescisión (L15-16)", () => {
    expect(installmentPeriodsDue({ ...base, endDate: "2026-02-28", today: "2026-12-01" })).toEqual([
      "2026-01-01",
      "2026-02-01",
    ]);
    expect(
      installmentPeriodsDue({ ...base, terminatedOn: "2026-02-10", today: "2026-12-01" }),
    ).toEqual(["2026-01-01", "2026-02-01"]);
    // Una rescisión posterior al fin no extiende el plazo.
    expect(
      installmentPeriodsDue({
        ...base,
        endDate: "2026-01-31",
        terminatedOn: "2026-06-01",
        today: "2026-12-01",
      }),
    ).toEqual(["2026-01-01"]);
  });

  it("una cuota anulada se vuelve a generar (solo cuentan las no anuladas)", () => {
    expect(
      installmentPeriodsDue({ ...base, existingPeriods: ["2026-01-01", "2026-03-01"] }),
    ).toContain("2026-02-01");
  });

  it("los períodos anteriores a firstInstallmentPeriod no se generan; un primer período que no es día 1 es un error", () => {
    expect(installmentPeriodsDue({ ...base, firstInstallmentPeriod: "2026-03-01" })).toEqual([
      "2026-03-01",
    ]);
    expect(() => installmentPeriodsDue({ ...base, firstInstallmentPeriod: "2026-03-15" })).toThrow(
      RangeError,
    );
  });
});

describe("períodos incompletos y cargos vigentes", () => {
  it("el primer mes incompleto y el último mes incompleto son parciales (L15-07)", () => {
    const terms = { startDate: "2026-01-15", endDate: "2026-12-14", terminatedOn: null };
    expect(isPartialInstallmentPeriod("2026-01-01", terms)).toBe(true);
    expect(isPartialInstallmentPeriod("2026-02-01", terms)).toBe(false);
    expect(isPartialInstallmentPeriod("2026-12-01", terms)).toBe(true);
    expect(isPartialInstallmentPeriod("2026-11-01", terms)).toBe(false);
  });

  it("un contrato del 1.º al último día del mes no tiene períodos parciales (febrero bisiesto incluido)", () => {
    const terms = { startDate: "2028-01-01", endDate: "2028-02-29", terminatedOn: null };
    expect(isPartialInstallmentPeriod("2028-01-01", terms)).toBe(false);
    expect(isPartialInstallmentPeriod("2028-02-01", terms)).toBe(false);
    expect(isPartialInstallmentPeriod("2028-02-01", { ...terms, endDate: "2028-02-28" })).toBe(
      true,
    );
  });

  it("la rescisión a mitad de mes deja ese último período incompleto", () => {
    const terms = { startDate: "2026-01-01", endDate: "2027-12-31", terminatedOn: "2026-05-10" };
    expect(isPartialInstallmentPeriod("2026-05-01", terms)).toBe(true);
    expect(isPartialInstallmentPeriod("2026-04-01", terms)).toBe(false);
  });

  it("un cargo está vigente de fromPeriod a toPeriod, sin fin si toPeriod es nulo", () => {
    const t = { fromPeriod: "2026-03-01", toPeriod: "2026-05-01" as string | null };
    expect(isTemplateActiveInPeriod(t, "2026-02-01")).toBe(false);
    expect(isTemplateActiveInPeriod(t, "2026-03-01")).toBe(true);
    expect(isTemplateActiveInPeriod(t, "2026-05-01")).toBe(true);
    expect(isTemplateActiveInPeriod(t, "2026-06-01")).toBe(false);
    expect(isTemplateActiveInPeriod({ ...t, toPeriod: null }, "2030-01-01")).toBe(true);
  });
});

describe("planInstallment (L15: líneas, borrador o emitida)", () => {
  const tpl = (over: Partial<InstallmentTemplateInput> = {}): InstallmentTemplateInput => ({
    id: U1,
    kind: "expenses",
    description: "Expensas",
    amount: 3_500_000,
    fromPeriod: "2026-01-01",
    toPeriod: null,
    ...over,
  });
  const plan = (over: Partial<Parameters<typeof planInstallment>[0]> = {}) =>
    planInstallment({
      periodMonth: "2026-03-01",
      dueDay: 10,
      rentAmount: 40_000_000,
      ...term,
      templates: [],
      ...over,
    });

  it("solo alquiler: emitida con el alquiler vigente (L15-03)", () => {
    const p = plan();
    expect(p).toMatchObject({
      periodMonth: "2026-03-01",
      dueDate: "2026-03-10",
      totalAmount: 40_000_000,
      status: "issued",
      reviewReason: null,
    });
    expect(p.lines).toEqual([
      { kind: "rent", description: "Alquiler", amount: 40_000_000, templateId: null },
    ]);
  });

  it("con cargos fijos y un descuento: orden por tipo y total con signo (L15-14)", () => {
    const p = plan({
      templates: [
        tpl({ id: U1, kind: "discount", description: "Bonificación", amount: 500_000 }),
        tpl({ id: U2, kind: "utilities", description: "Agua", amount: 120_000 }),
        tpl({ id: U3, kind: "expenses", description: "Expensas", amount: 3_500_000 }),
      ],
    });
    expect(p.lines.map((l) => l.kind)).toEqual(["rent", "expenses", "utilities", "discount"]);
    expect(p.lines.map((l) => l.amount)).toEqual([40_000_000, 3_500_000, 120_000, -500_000]);
    expect(p.totalAmount).toBe(43_120_000);
    expect(p.status).toBe("issued");
    expect(p.lines[3]?.templateId).toBe(U1);
  });

  it("los cargos fuera de su vigencia no entran", () => {
    const p = plan({
      templates: [tpl({ fromPeriod: "2026-06-01" }), tpl({ id: U2, toPeriod: "2026-02-01" })],
    });
    expect(p.lines).toHaveLength(1);
  });

  it("línea variable sin monto: borrador con variable_amount y sin asiento (L15-06)", () => {
    const p = plan({ templates: [tpl({ amount: null })] });
    expect(p.status).toBe("draft");
    expect(p.reviewReason).toBe("variable_amount");
    expect(p.lines[1]).toMatchObject({ kind: "expenses", amount: null });
    expect(p.totalAmount).toBe(40_000_000); // provisional
  });

  it("período incompleto: borrador con partial_period y el alquiler queda sin monto (sin prorrateo, L15-07)", () => {
    const p = plan({ periodMonth: "2026-01-01", startDate: "2026-01-15" });
    expect(p.status).toBe("draft");
    expect(p.reviewReason).toBe("partial_period");
    expect(p.lines[0]).toMatchObject({ kind: "rent", amount: null });
    expect(p.totalAmount).toBe(0);
  });

  it("si el período es incompleto y además hay una línea variable, el motivo es partial_period", () => {
    const p = plan({
      periodMonth: "2026-01-01",
      startDate: "2026-01-15",
      templates: [tpl({ amount: null })],
    });
    expect(p.reviewReason).toBe("partial_period");
  });

  it("un día de vencimiento 28 en febrero queda en febrero (L15-11)", () => {
    expect(plan({ periodMonth: "2026-02-01", dueDay: 28 }).dueDate).toBe("2026-02-28");
  });

  it("un total negativo no se planifica (los descuentos no pueden superar la cuota)", () => {
    expect(() =>
      plan({
        templates: [tpl({ kind: "discount", description: "Descuento", amount: 40_000_001 })],
      }),
    ).toThrow(RangeError);
    expect(
      plan({ templates: [tpl({ kind: "discount", description: "Descuento", amount: 40_000_000 })] })
        .totalAmount,
    ).toBe(0);
  });

  it("un alquiler inválido es un error de programación", () => {
    expect(() => plan({ rentAmount: 0 })).toThrow(RangeError);
    expect(() => plan({ rentAmount: 10.5 })).toThrow(RangeError);
  });
});

describe("consultas y DTOs de cuotas", () => {
  const summary = {
    id: U1,
    contractId: U2,
    contractNumber: 1,
    property: { id: U1, address: "Calle 1" },
    lessee: { id: U2, name: "Persona de prueba" },
    periodMonth: "2026-04-01",
    dueDate: "2026-04-10",
    status: "issued",
    reviewReason: null,
    currency: "ARS",
    totalAmount: 42_447_200,
    paidAmount: 0,
    balanceAmount: 42_447_200,
    isOverdue: false,
    daysOverdue: 0,
  };
  const detail = {
    ...summary,
    lines: [
      {
        id: U1,
        position: 1,
        kind: "rent",
        description: "Alquiler",
        amount: 42_447_200,
        templateId: null,
        reimbursesExpenseId: null,
      },
    ],
    interestFromDate: "2026-04-10",
    lateFeeUnpaid: 0,
    issuedAt: NOW,
    voidedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("InstallmentListQuerySchema: válida con los filtros y página por defecto 1", () => {
    const q = InstallmentListQuerySchema.parse({
      contractId: U1,
      status: "issued",
      period: "2026-04-01",
      overdue: "true",
    });
    expect(q.overdue).toBe(true);
    expect(q.page).toBe(1);
    expect(InstallmentListQuerySchema.parse({ overdue: "false" }).overdue).toBe(false);
  });

  it("InstallmentListQuerySchema: inválida con un período que no es día 1, un estado inexistente o overdue mal escrito", () => {
    expect(InstallmentListQuerySchema.safeParse({ period: "2026-04-15" }).success).toBe(false);
    expect(InstallmentListQuerySchema.safeParse({ status: "late" }).success).toBe(false);
    expect(InstallmentListQuerySchema.safeParse({ overdue: "yes" }).success).toBe(false);
    expect(InstallmentListQuerySchema.safeParse({ contractId: "1" }).success).toBe(false);
    expect(InstallmentIdParamSchema.safeParse({ id: "1" }).success).toBe(false);
    expect(InstallmentIdParamSchema.safeParse({ id: U1 }).success).toBe(true);
  });

  it("resumen y detalle válidos; una línea de borrador admite monto nulo y un descuento va negativo", () => {
    expect(InstallmentSummaryDtoSchema.safeParse(summary).success).toBe(true);
    expect(InstallmentDetailDtoSchema.safeParse(detail).success).toBe(true);
    const draftLine = { ...detail.lines[0], amount: null };
    expect(InstallmentLineDtoSchema.safeParse(draftLine).success).toBe(true);
    expect(
      InstallmentLineDtoSchema.safeParse({ ...draftLine, kind: "discount", amount: -5 }).success,
    ).toBe(true);
  });

  it("DTO inválido: monto decimal, estado inexistente, saldo negativo o período mal formado", () => {
    expect(InstallmentSummaryDtoSchema.safeParse({ ...summary, totalAmount: 1.5 }).success).toBe(
      false,
    );
    expect(InstallmentSummaryDtoSchema.safeParse({ ...summary, status: "overdue" }).success).toBe(
      false,
    );
    expect(InstallmentSummaryDtoSchema.safeParse({ ...summary, balanceAmount: -1 }).success).toBe(
      false,
    );
    expect(
      InstallmentSummaryDtoSchema.safeParse({ ...summary, periodMonth: "2026-04-02" }).success,
    ).toBe(false);
    expect(InstallmentLineDtoSchema.safeParse({ ...detail.lines[0], position: 0 }).success).toBe(
      false,
    );
  });

  it("totalAmount negativo: solo un borrador (O-37); los demás estados lo rechazan y el tope se respeta", () => {
    const draft = {
      ...summary,
      status: "draft",
      reviewReason: "negative_total",
      totalAmount: -150_000,
      balanceAmount: 0,
    };
    expect(InstallmentSummaryDtoSchema.safeParse(draft).success).toBe(true);
    expect(InstallmentDetailDtoSchema.safeParse({ ...detail, ...draft }).success).toBe(true);
    for (const status of ["issued", "partial", "paid", "void"]) {
      expect(
        InstallmentSummaryDtoSchema.safeParse({ ...draft, status, reviewReason: null }).success,
      ).toBe(false);
      expect(
        InstallmentDetailDtoSchema.safeParse({ ...detail, ...draft, status, reviewReason: null })
          .success,
      ).toBe(false);
    }
    expect(InstallmentSummaryDtoSchema.safeParse({ ...summary, totalAmount: 0 }).success).toBe(
      true,
    );
    expect(
      InstallmentSummaryDtoSchema.safeParse({ ...draft, totalAmount: -MAX_MANAGEMENT_AMOUNT })
        .success,
    ).toBe(true);
    expect(
      InstallmentSummaryDtoSchema.safeParse({ ...draft, totalAmount: -MAX_MANAGEMENT_AMOUNT - 1 })
        .success,
    ).toBe(false);
    expect(InstallmentSummaryDtoSchema.safeParse({ ...draft, totalAmount: -1.5 }).success).toBe(
      false,
    );
    // El saldo sigue sin admitir negativos, ni siquiera en un borrador.
    expect(InstallmentSummaryDtoSchema.safeParse({ ...draft, balanceAmount: -1 }).success).toBe(
      false,
    );
  });

  it("lista blanca: ningún DTO lleva tenantId ni ids de asientos", () => {
    const keys = [
      ...collectKeys(InstallmentSummaryDtoSchema),
      ...collectKeys(InstallmentDetailDtoSchema),
    ].map((k) => k.toLowerCase());
    expect(keys).not.toContain("tenantid");
    expect(keys.some((k) => /transaction/.test(k))).toBe(false);
  });
});
