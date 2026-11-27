import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  ContractActivateSchema,
  ContractGuarantorsReplaceSchema,
  ContractLineTemplateInputSchema,
  ContractLineTemplatesReplaceSchema,
  ContractOwnersReplaceSchema,
  ContractTerminateSchema,
  DEFAULT_INDEX_LAG_DAYS,
  DEFAULT_INDEX_LAG_MONTHS,
  DepositReceiveSchema,
  DepositReturnSchema,
  LEASE_REGIME_RULES,
  LEASE_REGIMES,
  LeaseContractActiveUpdateSchema,
  LeaseContractCreateSchema,
  LeaseContractDetailDtoSchema,
  LeaseContractListQuerySchema,
  LeaseContractSummaryDtoSchema,
  LeaseContractUpdateSchema,
  MAX_GUARANTORS_PER_CONTRACT,
  MAX_LEASE_TERM_MONTHS,
  MAX_LINE_TEMPLATES_PER_CONTRACT,
  checkAdjustPeriodicity,
  checkLeaseDates,
  checkLeaseRegime,
  depositReturnSplitMatches,
  leaseRegimeMessage,
  resolveIndexLag,
  validateLeaseTerms,
  type LeaseIndexType,
  type LeaseRegime,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const U3 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const NOW = "2026-11-27T12:00:00.000Z";

const baseContract = {
  propertyId: U1,
  lesseeId: U2,
  regime: "law27551",
  startDate: "2026-06-01",
  endDate: "2028-05-31",
  currency: "ARS",
  baseRentAmount: 15_000_000,
  indexType: "icl",
  adjustEveryMonths: 12,
  dueDay: 5,
};

/** Primer problema de un parseo fallido: ruta, mensaje y `params.code` si lo trae. */
function firstIssue(result: {
  success: boolean;
  error?: { issues: readonly { path: PropertyKey[]; message: string }[] };
}) {
  expect(result.success).toBe(false);
  const issue = result.error!.issues[0]! as {
    path: PropertyKey[];
    message: string;
    params?: { code?: string };
  };
  return { path: issue.path, message: issue.message, code: issue.params?.code };
}

describe("LEASE_REGIME_RULES (reglas por régimen, D48 O-17)", () => {
  it("tiene una regla por régimen y los tres valores del enum", () => {
    expect([...LEASE_REGIMES]).toEqual(["law27551", "law27737", "dnu70_2023"]);
    expect(Object.keys(LEASE_REGIME_RULES).sort()).toEqual([...LEASE_REGIMES].sort());
  });

  it("law27551: ICL y cada 12 meses; law27737: ICL y cada 4 meses; dnu70_2023: libre", () => {
    expect(LEASE_REGIME_RULES.law27551).toEqual({
      indexTypes: ["icl"],
      fixedAdjustEveryMonths: 12,
    });
    expect(LEASE_REGIME_RULES.law27737).toEqual({ indexTypes: ["icl"], fixedAdjustEveryMonths: 4 });
    expect(LEASE_REGIME_RULES.dnu70_2023).toEqual({
      indexTypes: ["icl", "ipc", "none"],
      fixedAdjustEveryMonths: null,
    });
  });

  const cases: [LeaseRegime, LeaseIndexType, number | null, string | null][] = [
    ["law27551", "icl", 12, null],
    ["law27551", "icl", 6, "adjust_every_months_fixed"],
    ["law27551", "icl", 4, "adjust_every_months_fixed"],
    ["law27551", "ipc", 12, "index_type_not_allowed"],
    ["law27551", "none", null, "index_type_not_allowed"],
    ["law27737", "icl", 4, null],
    ["law27737", "icl", 12, "adjust_every_months_fixed"],
    ["law27737", "ipc", 4, "index_type_not_allowed"],
    ["law27737", "none", null, "index_type_not_allowed"],
    ["dnu70_2023", "icl", 1, null],
    ["dnu70_2023", "icl", 12, null],
    ["dnu70_2023", "ipc", 3, null],
    ["dnu70_2023", "none", null, null],
  ];
  it.each(cases)("%s con %s cada %s → %s", (regime, indexType, adjustEveryMonths, expected) => {
    expect(checkLeaseRegime({ regime, indexType, adjustEveryMonths })).toBe(expected);
  });

  it("los mensajes están en español y el de periodicidad nombra los meses que exige la norma", () => {
    expect(leaseRegimeMessage("index_type_not_allowed", "law27551")).toBe(
      "El régimen del contrato no admite ese índice de ajuste",
    );
    expect(leaseRegimeMessage("adjust_every_months_fixed", "law27737")).toBe(
      "El régimen del contrato exige ajustar cada 4 meses",
    );
  });
});

describe("periodicidad, fechas y desfase", () => {
  it("la periodicidad es obligatoria con índice y no existe sin índice", () => {
    expect(checkAdjustPeriodicity("icl", 12)).toBeNull();
    expect(checkAdjustPeriodicity("none", null)).toBeNull();
    expect(checkAdjustPeriodicity("icl", null)).toBe("required");
    expect(checkAdjustPeriodicity("ipc", null)).toBe("required");
    expect(checkAdjustPeriodicity("none", 12)).toBe("must_be_empty");
  });

  it("checkLeaseDates: el fin es posterior al inicio y el plazo no pasa de 120 meses", () => {
    expect(MAX_LEASE_TERM_MONTHS).toBe(120);
    expect(checkLeaseDates("2026-06-01", "2028-05-31")).toBeNull();
    expect(checkLeaseDates("2026-06-01", "2036-06-01")).toBeNull(); // justo 120 meses
    expect(checkLeaseDates("2026-06-01", "2036-06-02")).toBe("term_too_long");
    expect(checkLeaseDates("2026-06-01", "2026-06-01")).toBe("end_not_after_start");
    expect(checkLeaseDates("2026-06-01", "2026-05-31")).toBe("end_not_after_start");
    expect(checkLeaseDates("2024-02-29", "2034-02-28")).toBeNull();
    expect(checkLeaseDates("2995-01-01", "2999-12-31")).toBeNull(); // el tope cae fuera del calendario
    expect(() => checkLeaseDates("2026-02-31", "2027-01-01")).toThrow(RangeError);
  });

  it("resolveIndexLag: el IPC usa meses (2 por defecto), el ICL usa días (0), sin índice todo 0", () => {
    expect(DEFAULT_INDEX_LAG_MONTHS).toBe(2);
    expect(DEFAULT_INDEX_LAG_DAYS).toBe(0);
    expect(resolveIndexLag("ipc", {})).toEqual({ indexLagMonths: 2, indexLagDays: 0 });
    expect(resolveIndexLag("ipc", { indexLagMonths: 3 })).toEqual({
      indexLagMonths: 3,
      indexLagDays: 0,
    });
    expect(resolveIndexLag("icl", {})).toEqual({ indexLagMonths: 0, indexLagDays: 0 });
    expect(resolveIndexLag("icl", { indexLagDays: 15 })).toEqual({
      indexLagMonths: 0,
      indexLagDays: 15,
    });
    expect(resolveIndexLag("none", { indexLagMonths: 3, indexLagDays: 9 })).toEqual({
      indexLagMonths: 0,
      indexLagDays: 0,
    });
  });

  it("validateLeaseTerms junta los problemas por campo y no juzga una fecha que no existe", () => {
    const issues = validateLeaseTerms({
      regime: "law27551",
      startDate: "2026-06-01",
      endDate: "2026-06-01",
      indexType: "ipc",
      adjustEveryMonths: 12,
      lateFeeDailyBp: 0,
    });
    expect(issues.map((i) => i.path)).toEqual(["endDate", "indexType"]);
    expect(issues[1]?.code).toBe("LEASE_REGIME_MISMATCH");
    expect(issues[0]?.code).toBeUndefined();

    expect(
      validateLeaseTerms({
        regime: "dnu70_2023",
        startDate: "2026-02-31",
        endDate: "no-es-fecha",
        indexType: "none",
        adjustEveryMonths: null,
        lateFeeDailyBp: 0,
      }),
    ).toEqual([]);
  });
});

describe("LeaseContractCreateSchema", () => {
  it("válido: un contrato de ley 27.551 con ICL anual; aplica los valores por defecto", () => {
    const parsed = LeaseContractCreateSchema.parse(baseContract);
    expect(parsed).toMatchObject({
      adjustEveryMonths: 12,
      lateFeeDailyBp: 0,
      lateFeeDestination: "owner",
      adminFeeBp: 0,
      adminFeeBase: "rent",
      depositAmount: 0,
      notifyLesseeOfAdjustments: true,
      indexLagMonths: 0,
      indexLagDays: 0,
    });
  });

  it("válido: contrato en USD sin índice bajo el DNU 70/2023 (caso CO-05)", () => {
    const parsed = LeaseContractCreateSchema.parse({
      ...baseContract,
      regime: "dnu70_2023",
      currency: "USD",
      baseRentAmount: 80_000,
      indexType: "none",
      adjustEveryMonths: undefined,
      startDate: "2026-06-01",
      endDate: "2028-05-31",
      adminFeeBp: 700,
      depositAmount: 80_000,
    });
    expect(parsed.adjustEveryMonths).toBeNull();
    expect(parsed.depositAmount).toBe(80_000);
    expect(parsed.currency).toBe("USD");
  });

  it("válido: IPC con desfase propio, punitorios con destino, garantes y cargos", () => {
    const parsed = LeaseContractCreateSchema.parse({
      ...baseContract,
      regime: "dnu70_2023",
      indexType: "ipc",
      adjustEveryMonths: 3,
      indexLagMonths: 3,
      lateFeeDailyBp: 10,
      lateFeeDestination: "agency",
      adminFeeBp: 600,
      adminFeeBase: "owner_collected",
      guarantorIds: [U3],
      lineTemplates: [
        { kind: "expenses", description: "Expensas", fromPeriod: "2026-06-01" },
        {
          kind: "discount",
          description: "Bonificación",
          amount: 100_000,
          fromPeriod: "2026-06-01",
          toPeriod: "2026-06-01",
        },
      ],
    });
    expect(parsed.indexLagMonths).toBe(3);
    expect(parsed.lateFeeDestination).toBe("agency");
    expect(parsed.lineTemplates?.[0]).toMatchObject({ amount: null, toPeriod: null });
  });

  it("válido: ICL con desfase en días y IPC sin indicarlo (usa el valor por defecto)", () => {
    expect(
      LeaseContractCreateSchema.parse({ ...baseContract, indexLagDays: 10 }).indexLagDays,
    ).toBe(10);
    expect(
      LeaseContractCreateSchema.parse({
        ...baseContract,
        regime: "dnu70_2023",
        indexType: "ipc",
        adjustEveryMonths: 6,
      }).indexLagMonths,
    ).toBe(2);
  });

  it("inválido: régimen incompatible con el índice (422 LEASE_REGIME_MISMATCH)", () => {
    const issue = firstIssue(
      LeaseContractCreateSchema.safeParse({ ...baseContract, indexType: "ipc" }),
    );
    expect(issue.path).toEqual(["indexType"]);
    expect(issue.code).toBe("LEASE_REGIME_MISMATCH");
    expect(issue.message).toBe("El régimen del contrato no admite ese índice de ajuste");
  });

  it("inválido: régimen incompatible con la periodicidad (ley 27.551 exige 12 meses, ley 27.737 exige 4)", () => {
    const annual = firstIssue(
      LeaseContractCreateSchema.safeParse({ ...baseContract, adjustEveryMonths: 6 }),
    );
    expect(annual.path).toEqual(["adjustEveryMonths"]);
    expect(annual.code).toBe("LEASE_REGIME_MISMATCH");
    expect(annual.message).toBe("El régimen del contrato exige ajustar cada 12 meses");
    const four = firstIssue(
      LeaseContractCreateSchema.safeParse({ ...baseContract, regime: "law27737" }),
    );
    expect(four.message).toBe("El régimen del contrato exige ajustar cada 4 meses");
    expect(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        regime: "law27737",
        adjustEveryMonths: 4,
      }).success,
    ).toBe(true);
  });

  it("inválido: sin índice no hay periodicidad; con índice es obligatoria (no es un error de régimen)", () => {
    const none = firstIssue(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        regime: "dnu70_2023",
        indexType: "none",
        adjustEveryMonths: 12,
      }),
    );
    expect(none.path).toEqual(["adjustEveryMonths"]);
    expect(none.code).toBeUndefined();
    const missing = firstIssue(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        regime: "dnu70_2023",
        adjustEveryMonths: undefined,
      }),
    );
    expect(missing.message).toBe("Indicá cada cuántos meses se ajusta el alquiler");
  });

  it("inválido: fin igual o anterior al inicio y plazo de más de 120 meses", () => {
    const same = firstIssue(
      LeaseContractCreateSchema.safeParse({ ...baseContract, endDate: "2026-06-01" }),
    );
    expect(same.path).toEqual(["endDate"]);
    expect(same.message).toBe("La fecha de fin debe ser posterior a la de inicio");
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, endDate: "2025-01-01" }).success,
    ).toBe(false);
    const long = firstIssue(
      LeaseContractCreateSchema.safeParse({ ...baseContract, endDate: "2036-06-02" }),
    );
    expect(long.message).toBe("El plazo del contrato no puede superar los 120 meses");
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, endDate: "2036-06-01" }).success,
    ).toBe(true);
  });

  it("inválido: fechas que no existen o con otro formato no hacen fallar al schema con una excepción", () => {
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, startDate: "2026-02-31" }).success,
    ).toBe(false);
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, endDate: "31/05/2028" }).success,
    ).toBe(false);
  });

  it("inválido: día de vencimiento fuera de 1 a 28", () => {
    for (const dueDay of [0, 29, 31, 5.5, -1]) {
      expect(LeaseContractCreateSchema.safeParse({ ...baseContract, dueDay }).success).toBe(false);
    }
    expect(LeaseContractCreateSchema.safeParse({ ...baseContract, dueDay: 28 }).success).toBe(true);
    expect(LeaseContractCreateSchema.safeParse({ ...baseContract, dueDay: 1 }).success).toBe(true);
  });

  it("inválido: monto en cero, negativo, decimal o enorme; moneda fuera de ARS y USD", () => {
    for (const baseRentAmount of [0, -1, 1.5, 9_000_000_000_000_001]) {
      expect(LeaseContractCreateSchema.safeParse({ ...baseContract, baseRentAmount }).success).toBe(
        false,
      );
    }
    for (const currency of ["EUR", "BRL", "ars", ""]) {
      expect(LeaseContractCreateSchema.safeParse({ ...baseContract, currency }).success).toBe(
        false,
      );
    }
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, depositAmount: -1 }).success,
    ).toBe(false);
  });

  it("inválido: punitorios, honorarios y desfase fuera de rango", () => {
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, lateFeeDailyBp: 101 }).success,
    ).toBe(false);
    expect(LeaseContractCreateSchema.safeParse({ ...baseContract, adminFeeBp: 2501 }).success).toBe(
      false,
    );
    expect(LeaseContractCreateSchema.safeParse({ ...baseContract, adminFeeBp: 2500 }).success).toBe(
      true,
    );
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, adminFeeBase: "all" }).success,
    ).toBe(false);
    expect(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        regime: "dnu70_2023",
        indexType: "ipc",
        adjustEveryMonths: 6,
        indexLagMonths: 4,
      }).success,
    ).toBe(false);
  });

  it("inválido: con punitorios hay que indicar a quién se asignan", () => {
    const issue = firstIssue(
      LeaseContractCreateSchema.safeParse({ ...baseContract, lateFeeDailyBp: 10 }),
    );
    expect(issue.path).toEqual(["lateFeeDestination"]);
    expect(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        lateFeeDailyBp: 10,
        lateFeeDestination: "owner",
      }).success,
    ).toBe(true);
  });

  it("inválido: el desfase en meses solo es del IPC y el de días solo del ICL", () => {
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, indexLagMonths: 1 }).success,
    ).toBe(false);
    expect(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        regime: "dnu70_2023",
        indexType: "ipc",
        adjustEveryMonths: 6,
        indexLagDays: 3,
      }).success,
    ).toBe(false);
  });

  it("inválido: faltan datos obligatorios, el inmueble o el inquilino no son UUID, garantes repetidos", () => {
    const { propertyId: _p, ...withoutProperty } = baseContract;
    void _p;
    expect(LeaseContractCreateSchema.safeParse(withoutProperty).success).toBe(false);
    expect(LeaseContractCreateSchema.safeParse({ ...baseContract, lesseeId: "x" }).success).toBe(
      false,
    );
    expect(
      LeaseContractCreateSchema.safeParse({ ...baseContract, guarantorIds: [U3, U3] }).success,
    ).toBe(false);
    expect(
      LeaseContractCreateSchema.safeParse({
        ...baseContract,
        guarantorIds: Array.from(
          { length: MAX_GUARANTORS_PER_CONTRACT + 1 },
          (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        ),
      }).success,
    ).toBe(false);
  });

  it("no acepta un número, un estado ni un tenantId del cliente (se descartan)", () => {
    const parsed = LeaseContractCreateSchema.parse({
      ...baseContract,
      number: 99,
      status: "active",
      tenantId: U1,
    });
    expect(parsed).not.toHaveProperty("number");
    expect(parsed).not.toHaveProperty("status");
    expect(parsed).not.toHaveProperty("tenantId");
  });
});

describe("LeaseContractUpdateSchema", () => {
  it("válido: edición parcial y periodicidad vacía", () => {
    expect(LeaseContractUpdateSchema.parse({ dueDay: 10 })).toEqual({ dueDay: 10 });
    expect(LeaseContractUpdateSchema.parse({ indexType: "none", adjustEveryMonths: null })).toEqual(
      { indexType: "none", adjustEveryMonths: null },
    );
  });

  it("inválido: sin campos, día de vencimiento, monto y moneda", () => {
    expect(LeaseContractUpdateSchema.safeParse({}).success).toBe(false);
    expect(LeaseContractUpdateSchema.safeParse({ dueDay: 30 }).success).toBe(false);
    expect(LeaseContractUpdateSchema.safeParse({ baseRentAmount: 0 }).success).toBe(false);
    expect(LeaseContractUpdateSchema.safeParse({ currency: "EUR" }).success).toBe(false);
  });

  it("no cambia el inmueble (se descarta) y las reglas cruzadas se corren sobre el contrato fusionado", () => {
    expect(LeaseContractUpdateSchema.parse({ dueDay: 3, propertyId: U1 })).toEqual({ dueDay: 3 });
    // El schema parcial no ve el régimen; la API valida el contrato completo:
    expect(LeaseContractUpdateSchema.safeParse({ indexType: "ipc" }).success).toBe(true);
    expect(
      validateLeaseTerms({
        regime: "law27551",
        startDate: "2026-06-01",
        endDate: "2028-05-31",
        indexType: "ipc",
        adjustEveryMonths: 12,
        lateFeeDailyBp: 0,
      })[0]?.code,
    ).toBe("LEASE_REGIME_MISMATCH");
  });

  it("un contrato activo solo cambia el aviso al inquilino", () => {
    expect(LeaseContractActiveUpdateSchema.parse({ notifyLesseeOfAdjustments: false })).toEqual({
      notifyLesseeOfAdjustments: false,
    });
    expect(LeaseContractActiveUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      LeaseContractActiveUpdateSchema.parse({ notifyLesseeOfAdjustments: true, dueDay: 9 }),
    ).toEqual({
      notifyLesseeOfAdjustments: true,
    });
  });
});

describe("cargos programados", () => {
  const ok = { kind: "expenses", description: "Expensas ordinarias", fromPeriod: "2026-06-01" };

  it("válido: monto variable (nulo o ausente), fijo, sin fin y de un solo mes", () => {
    expect(ContractLineTemplateInputSchema.parse(ok)).toEqual({
      ...ok,
      amount: null,
      toPeriod: null,
    });
    expect(
      ContractLineTemplateInputSchema.parse({ ...ok, amount: 5_000_000, toPeriod: "2026-06-01" }),
    ).toMatchObject({ amount: 5_000_000, toPeriod: "2026-06-01" });
    expect(
      ContractLineTemplateInputSchema.safeParse({ ...ok, kind: "discount", amount: 100 }).success,
    ).toBe(true);
  });

  it("inválido: período que no es día 1, final anterior al inicial, monto 0 o decimal, tipo desconocido", () => {
    expect(
      ContractLineTemplateInputSchema.safeParse({ ...ok, fromPeriod: "2026-06-15" }).success,
    ).toBe(false);
    const reversed = ContractLineTemplateInputSchema.safeParse({ ...ok, toPeriod: "2026-05-01" });
    expect(reversed.success).toBe(false);
    if (!reversed.success) {
      expect(reversed.error.issues[0]?.message).toBe(
        "El período final no puede ser anterior al inicial",
      );
    }
    expect(ContractLineTemplateInputSchema.safeParse({ ...ok, amount: 0 }).success).toBe(false);
    expect(ContractLineTemplateInputSchema.safeParse({ ...ok, amount: 10.5 }).success).toBe(false);
    expect(ContractLineTemplateInputSchema.safeParse({ ...ok, kind: "rent" }).success).toBe(false);
  });

  it("inválido: descripción vacía, de más de 80 o con caracteres de control", () => {
    expect(ContractLineTemplateInputSchema.safeParse({ ...ok, description: "  " }).success).toBe(
      false,
    );
    expect(
      ContractLineTemplateInputSchema.safeParse({ ...ok, description: "a".repeat(81) }).success,
    ).toBe(false);
    expect(
      ContractLineTemplateInputSchema.safeParse({ ...ok, description: "a".repeat(80) }).success,
    ).toBe(true);
    expect(
      ContractLineTemplateInputSchema.safeParse({ ...ok, description: "Luz\u0007" }).success,
    ).toBe(false);
  });

  it("PUT /line-templates: acepta la lista vacía y el tope de cargos", () => {
    expect(ContractLineTemplatesReplaceSchema.safeParse({ lineTemplates: [] }).success).toBe(true);
    const many = Array.from({ length: MAX_LINE_TEMPLATES_PER_CONTRACT + 1 }, () => ok);
    expect(ContractLineTemplatesReplaceSchema.safeParse({ lineTemplates: many }).success).toBe(
      false,
    );
    expect(
      ContractLineTemplatesReplaceSchema.safeParse({ lineTemplates: many.slice(1) }).success,
    ).toBe(true);
  });
});

describe("garantes y propietarios al firmar", () => {
  it("garantes: válido, vacío (se quitan todos) y sin repetir", () => {
    expect(
      ContractGuarantorsReplaceSchema.safeParse({
        guarantors: [{ personId: U1 }, { personId: U2 }],
      }).success,
    ).toBe(true);
    expect(ContractGuarantorsReplaceSchema.safeParse({ guarantors: [] }).success).toBe(true);
    expect(
      ContractGuarantorsReplaceSchema.safeParse({
        guarantors: [{ personId: U1 }, { personId: U1 }],
      }).success,
    ).toBe(false);
    expect(
      ContractGuarantorsReplaceSchema.safeParse({ guarantors: [{ personId: "x" }] }).success,
    ).toBe(false);
  });

  it("propietarios al firmar: mismas reglas que los del inmueble (suma 10000, OWNER_SHARES_INVALID)", () => {
    expect(
      ContractOwnersReplaceSchema.safeParse({ owners: [{ personId: U1, shareBp: 10000 }] }).success,
    ).toBe(true);
    const bad = ContractOwnersReplaceSchema.safeParse({
      owners: [
        { personId: U1, shareBp: 5000 },
        { personId: U2, shareBp: 4000 },
      ],
    });
    expect(firstIssue(bad).code).toBe("OWNER_SHARES_INVALID");
  });
});

describe("activar, rescindir y depósito", () => {
  it("activar: sin cuerpo, con primer período y con depósito recibido", () => {
    expect(ContractActivateSchema.safeParse({}).success).toBe(true);
    expect(
      ContractActivateSchema.safeParse({
        firstInstallmentPeriod: "2026-07-01",
        deposit: { cashAccountId: U1, receivedOn: "2026-05-28" },
      }).success,
    ).toBe(true);
  });

  it("activar inválido: el primer período no es día 1; el depósito sin caja ni fecha", () => {
    expect(ContractActivateSchema.safeParse({ firstInstallmentPeriod: "2026-07-15" }).success).toBe(
      false,
    );
    expect(
      ContractActivateSchema.safeParse({ deposit: { receivedOn: "2026-05-28" } }).success,
    ).toBe(false);
    expect(
      ContractActivateSchema.safeParse({ deposit: { cashAccountId: U1, receivedOn: "2026-13-01" } })
        .success,
    ).toBe(false);
  });

  it("rescindir: válido con un motivo y fecha; inválido con motivo desconocido o sin fecha", () => {
    expect(
      ContractTerminateSchema.safeParse({ terminatedOn: "2027-03-31", reason: "mutual_agreement" })
        .success,
    ).toBe(true);
    expect(
      ContractTerminateSchema.safeParse({ terminatedOn: "2027-03-31", reason: "x" }).success,
    ).toBe(false);
    expect(ContractTerminateSchema.safeParse({ reason: "breach" }).success).toBe(false);
  });

  it("recibir el depósito: caja y fecha", () => {
    expect(
      DepositReceiveSchema.safeParse({ cashAccountId: U1, receivedOn: "2026-05-28" }).success,
    ).toBe(true);
    expect(
      DepositReceiveSchema.safeParse({ cashAccountId: "x", receivedOn: "2026-05-28" }).success,
    ).toBe(false);
  });

  it("devolver el depósito (CO-05): reparte con daños al propietario; el reparto debe sumar el depósito", () => {
    const split = {
      cashAccountId: U1,
      returnedOn: "2028-06-05",
      toLesseeAmount: 65_000,
      toOwnersAmount: 15_000,
    };
    expect(DepositReturnSchema.safeParse(split).success).toBe(true);
    expect(DepositReturnSchema.safeParse({ ...split, toOwnersAmount: 0 }).success).toBe(true);
    expect(depositReturnSplitMatches(80_000, split)).toBe(true);
    expect(depositReturnSplitMatches(80_000, { ...split, toOwnersAmount: 14_999 })).toBe(false);
  });

  it("devolver el depósito inválido: ambos en cero, negativos o decimales", () => {
    const base = { cashAccountId: U1, returnedOn: "2028-06-05" };
    expect(
      DepositReturnSchema.safeParse({ ...base, toLesseeAmount: 0, toOwnersAmount: 0 }).success,
    ).toBe(false);
    expect(
      DepositReturnSchema.safeParse({ ...base, toLesseeAmount: -1, toOwnersAmount: 5 }).success,
    ).toBe(false);
    expect(
      DepositReturnSchema.safeParse({ ...base, toLesseeAmount: 1.5, toOwnersAmount: 5 }).success,
    ).toBe(false);
  });
});

describe("consulta de contratos", () => {
  it("válido: filtros y paginación por defecto", () => {
    const parsed = LeaseContractListQuerySchema.parse({
      status: "active",
      q: " perez ",
      propertyId: U1,
      endingBefore: "2027-01-01",
    });
    expect(parsed).toMatchObject({ status: "active", q: "perez", page: 1, pageSize: 20 });
  });

  it("inválido: estado desconocido, inmueble que no es UUID y fecha inexistente", () => {
    expect(LeaseContractListQuerySchema.safeParse({ status: "open" }).success).toBe(false);
    expect(LeaseContractListQuerySchema.safeParse({ propertyId: "x" }).success).toBe(false);
    expect(LeaseContractListQuerySchema.safeParse({ endingBefore: "2027-02-30" }).success).toBe(
      false,
    );
  });
});

describe("DTOs de contratos", () => {
  const property = { id: U1, address: "Calle Falsa 123" };
  const lessee = { id: U2, name: "Caro Prueba" };
  const summary = {
    id: U3,
    number: 5,
    status: "active",
    property,
    lessee,
    startDate: "2026-06-01",
    endDate: "2028-05-31",
    terminatedOn: null,
    currency: "USD",
    currentRentAmount: 80_000,
    indexType: "none",
  };
  const detail = {
    id: U3,
    number: 5,
    status: "active",
    regime: "dnu70_2023",
    property,
    lessee,
    startDate: "2026-06-01",
    endDate: "2028-05-31",
    currency: "USD",
    baseRentAmount: 80_000,
    currentRentAmount: 80_000,
    currentRentFrom: null,
    indexType: "none",
    adjustEveryMonths: null,
    indexLagMonths: 0,
    indexLagDays: 0,
    dueDay: 5,
    lateFeeDailyBp: 0,
    lateFeeDestination: "owner",
    adminFeeBp: 700,
    adminFeeBase: "rent",
    firstInstallmentPeriod: "2026-06-01",
    adjustmentAnchor: "2026-06-01",
    depositAmount: 80_000,
    depositStatus: "held",
    notifyLesseeOfAdjustments: true,
    terminatedOn: null,
    terminationReason: null,
    previousContractId: null,
    activatedAt: NOW,
    owners: [{ person: { id: U1, name: "García" }, shareBp: 10000 }],
    guarantors: [],
    lineTemplates: [
      {
        id: U1,
        kind: "expenses",
        description: "Expensas",
        amount: null,
        fromPeriod: "2026-06-01",
        toPeriod: null,
        reimbursesExpenseId: null,
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("válido: fila de la lista y ficha completa de un borrador y de uno activo", () => {
    expect(LeaseContractSummaryDtoSchema.safeParse(summary).success).toBe(true);
    expect(LeaseContractDetailDtoSchema.safeParse(detail).success).toBe(true);
    expect(
      LeaseContractDetailDtoSchema.safeParse({
        ...detail,
        status: "draft",
        activatedAt: null,
        firstInstallmentPeriod: null,
        adjustmentAnchor: null,
        depositStatus: "pending",
      }).success,
    ).toBe(true);
  });

  it("inválido: estado, monto en cero, vencimiento fuera de rango, período que no es día 1", () => {
    expect(LeaseContractDetailDtoSchema.safeParse({ ...detail, status: "open" }).success).toBe(
      false,
    );
    expect(LeaseContractDetailDtoSchema.safeParse({ ...detail, baseRentAmount: 0 }).success).toBe(
      false,
    );
    expect(LeaseContractDetailDtoSchema.safeParse({ ...detail, dueDay: 29 }).success).toBe(false);
    expect(
      LeaseContractDetailDtoSchema.safeParse({ ...detail, firstInstallmentPeriod: "2026-06-10" })
        .success,
    ).toBe(false);
    expect(LeaseContractSummaryDtoSchema.safeParse({ ...summary, number: 0 }).success).toBe(false);
  });

  it("no expone tenantId ni datos de un tercero; los propietarios llevan solo id, nombre y porcentaje", () => {
    for (const schema of [LeaseContractSummaryDtoSchema, LeaseContractDetailDtoSchema]) {
      const keys = collectKeys(schema);
      expect(keys).not.toContain("tenantId");
      expect(keys).not.toContain("documentNumber");
      expect(keys).not.toContain("cbu");
    }
    const parsed = LeaseContractDetailDtoSchema.parse({
      ...detail,
      tenantId: U1,
      owners: [
        { person: { id: U1, name: "García", cbu: "x", documentNumber: "1" }, shareBp: 10000 },
      ],
    });
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed.owners[0]?.person).toEqual({ id: U1, name: "García" });
  });
});
