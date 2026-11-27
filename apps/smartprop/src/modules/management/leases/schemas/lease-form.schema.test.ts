import { describe, expect, it } from "vitest";
import { leaseDetail } from "@/test/management-leases";
import {
  Step1Schema,
  Step2Schema,
  Step3Schema,
  Step4Schema,
  Step5Schema,
  allowedIndexTypes,
  amountOf,
  createBody,
  emptyLeaseForm,
  indexDefaults,
  leaseToForm,
  regimeDefaults,
  step3Body,
  step4Body,
  step5LinesBody,
  type LeaseFormValues,
} from "./lease-form.schema";

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

function form(over: Partial<LeaseFormValues> = {}): LeaseFormValues {
  return { ...emptyLeaseForm(), ...over };
}

const messages = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => Object.fromEntries((result.error?.issues ?? []).map((i) => [i.path.join("."), i.message]));

describe("alta guiada · paso 1 (inmueble y partes)", () => {
  it("pide inmueble e inquilino", () => {
    const result = Step1Schema.safeParse(form());
    expect(result.success).toBe(false);
    expect(messages(result)).toMatchObject({
      propertyId: "Elegí el inmueble",
      lesseeId: "Elegí el inquilino",
    });
  });

  it("acepta hasta 10 garantes distintos y rechaza repetidos", () => {
    const base = { propertyId: uuid(1), lesseeId: uuid(2) };
    expect(Step1Schema.safeParse({ ...base, guarantorIds: [uuid(3), uuid(4)] }).success).toBe(true);
    const repeated = Step1Schema.safeParse({ ...base, guarantorIds: [uuid(3), uuid(3)] });
    expect(messages(repeated).guarantorIds).toBe("Un garante no puede repetirse");
    const eleven = Array.from({ length: 11 }, (_, i) => uuid(i + 10));
    expect(Step1Schema.safeParse({ ...base, guarantorIds: eleven }).success).toBe(false);
  });
});

describe("alta guiada · paso 2 (plazo y monto)", () => {
  const ok = {
    startDate: "2026-12-01",
    endDate: "2028-11-30",
    currency: "ARS",
    baseRent: "450.000",
    dueDay: "10",
  };

  it("un plazo valido pasa", () => {
    expect(Step2Schema.safeParse(ok).success).toBe(true);
  });

  it("fin no posterior al inicio y plazo mayor a 120 meses (L14-07)", () => {
    expect(messages(Step2Schema.safeParse({ ...ok, endDate: "2026-12-01" })).endDate).toBe(
      "La fecha de fin debe ser posterior a la de inicio",
    );
    expect(messages(Step2Schema.safeParse({ ...ok, endDate: "2037-01-01" })).endDate).toContain(
      "120 meses",
    );
  });

  it("monto cero o con formato raro y dia de vencimiento fuera de 1 a 28", () => {
    expect(messages(Step2Schema.safeParse({ ...ok, baseRent: "0" })).baseRent).toBe(
      "El alquiler debe ser mayor a cero",
    );
    expect(messages(Step2Schema.safeParse({ ...ok, baseRent: "145.5" })).baseRent).toContain(
      "Escribí solo números",
    );
    expect(messages(Step2Schema.safeParse({ ...ok, dueDay: "29" })).dueDay).toBe(
      "El día de vencimiento tiene que estar entre 1 y 28",
    );
    expect(messages(Step2Schema.safeParse({ ...ok, baseRent: "" })).baseRent).toBe(
      "El alquiler es obligatorio",
    );
  });

  it("una fecha que no existe no se juzga dos veces", () => {
    const result = Step2Schema.safeParse({ ...ok, startDate: "2026-02-31" });
    expect(result.success).toBe(false);
    expect(messages(result).endDate).toBeUndefined();
  });
});

describe("alta guiada · paso 3 (ajuste) con las reglas por regimen de shared", () => {
  const base = {
    regime: "dnu70_2023",
    indexType: "none",
    adjustEveryMonths: "",
    indexLagMonths: "",
    indexLagDays: "",
    notifyLessee: true,
  } as const;

  it("ley 27.551: solo ICL y cada 12 meses", () => {
    expect(
      Step3Schema.safeParse({
        ...base,
        regime: "law27551",
        indexType: "icl",
        adjustEveryMonths: "12",
        indexLagDays: "0",
      }).success,
    ).toBe(true);
    const ipc = Step3Schema.safeParse({
      ...base,
      regime: "law27551",
      indexType: "ipc",
      adjustEveryMonths: "12",
      indexLagMonths: "2",
    });
    expect(messages(ipc).indexType).toBe("El régimen del contrato no admite ese índice de ajuste");
    const six = Step3Schema.safeParse({
      ...base,
      regime: "law27551",
      indexType: "icl",
      adjustEveryMonths: "6",
      indexLagDays: "0",
    });
    expect(messages(six).adjustEveryMonths).toBe(
      "El régimen del contrato exige ajustar cada 12 meses",
    );
    const none = Step3Schema.safeParse({ ...base, regime: "law27551" });
    expect(messages(none).indexType).toBe("El régimen del contrato no admite ese índice de ajuste");
  });

  it("ley 27.737: ICL cada 4 meses", () => {
    expect(
      Step3Schema.safeParse({
        ...base,
        regime: "law27737",
        indexType: "icl",
        adjustEveryMonths: "4",
        indexLagDays: "0",
      }).success,
    ).toBe(true);
    const twelve = Step3Schema.safeParse({
      ...base,
      regime: "law27737",
      indexType: "icl",
      adjustEveryMonths: "12",
      indexLagDays: "0",
    });
    expect(messages(twelve).adjustEveryMonths).toBe(
      "El régimen del contrato exige ajustar cada 4 meses",
    );
  });

  it("DNU 70/2023: libre, con periodicidad de 1 a 12", () => {
    expect(
      Step3Schema.safeParse({
        ...base,
        indexType: "ipc",
        adjustEveryMonths: "3",
        indexLagMonths: "2",
      }).success,
    ).toBe(true);
    expect(Step3Schema.safeParse(base).success).toBe(true);
    expect(
      messages(
        Step3Schema.safeParse({
          ...base,
          indexType: "ipc",
          adjustEveryMonths: "13",
          indexLagMonths: "2",
        }),
      ).adjustEveryMonths,
    ).toBe("La periodicidad tiene que estar entre 1 y 12 meses");
  });

  it("con indice la periodicidad es obligatoria y sin indice no existe", () => {
    expect(
      messages(
        Step3Schema.safeParse({
          ...base,
          indexType: "ipc",
          adjustEveryMonths: "",
          indexLagMonths: "2",
        }),
      ).adjustEveryMonths,
    ).toBe("Indicá cada cuántos meses se ajusta el alquiler");
    expect(
      messages(Step3Schema.safeParse({ ...base, adjustEveryMonths: "6" })).adjustEveryMonths,
    ).toBe("Un contrato sin índice no tiene periodicidad de ajuste");
  });

  it("desfase: IPC en meses (0 a 3) e ICL en dias (0 a 31)", () => {
    const ipc = { ...base, indexType: "ipc", adjustEveryMonths: "3" } as const;
    expect(
      messages(Step3Schema.safeParse({ ...ipc, indexLagMonths: "4" })).indexLagMonths,
    ).toContain("entre 0 y 3");
    const icl = { ...base, indexType: "icl", adjustEveryMonths: "12" } as const;
    expect(messages(Step3Schema.safeParse({ ...icl, indexLagDays: "32" })).indexLagDays).toContain(
      "entre 0 y 31",
    );
  });

  it("al cambiar de regimen o de indice los valores se acomodan a la norma", () => {
    expect(allowedIndexTypes("law27551")).toEqual(["icl"]);
    expect(regimeDefaults("law27551", { indexType: "none", adjustEveryMonths: "" })).toEqual({
      indexType: "icl",
      adjustEveryMonths: "12",
    });
    expect(regimeDefaults("law27737", { indexType: "icl", adjustEveryMonths: "12" })).toEqual({
      indexType: "icl",
      adjustEveryMonths: "4",
    });
    expect(regimeDefaults("dnu70_2023", { indexType: "ipc", adjustEveryMonths: "6" })).toEqual({
      indexType: "ipc",
      adjustEveryMonths: "6",
    });
    expect(indexDefaults("dnu70_2023", "ipc", "")).toEqual({
      adjustEveryMonths: "12",
      indexLagMonths: "2",
      indexLagDays: "",
    });
    expect(indexDefaults("dnu70_2023", "none", "6")).toEqual({
      adjustEveryMonths: "",
      indexLagMonths: "",
      indexLagDays: "",
    });
  });

  it("el cuerpo manda solo el desfase que aplica al indice (la API rechaza el otro, aunque sea 0)", () => {
    expect(
      step3Body(
        form({
          regime: "dnu70_2023",
          indexType: "ipc",
          adjustEveryMonths: "3",
          indexLagMonths: "2",
        }),
      ),
    ).toEqual({
      regime: "dnu70_2023",
      indexType: "ipc",
      adjustEveryMonths: 3,
      indexLagMonths: 2,
      notifyLesseeOfAdjustments: true,
    });
    expect(
      step3Body(
        form({ regime: "law27551", indexType: "icl", adjustEveryMonths: "12", indexLagDays: "5" }),
      ),
    ).toEqual({
      regime: "law27551",
      indexType: "icl",
      adjustEveryMonths: 12,
      indexLagDays: 5,
      notifyLesseeOfAdjustments: true,
    });
    // Regresion (navegador, paso 3 sin indice): `indexLagMonths: 0` daba 422 «solo aplica al IPC».
    const none = step3Body(form());
    expect(none).toEqual({
      regime: "dnu70_2023",
      indexType: "none",
      adjustEveryMonths: null,
      notifyLesseeOfAdjustments: true,
    });
    expect(none).not.toHaveProperty("indexLagMonths");
    expect(none).not.toHaveProperty("indexLagDays");
  });
});

describe("alta guiada · pasos 4 y 5", () => {
  it("punitorios hasta 1 % por dia y honorarios hasta 25 %", () => {
    const ok = {
      lateFeePercent: "0,10",
      lateFeeDestination: "owner",
      adminFeePercent: "5",
      adminFeeBase: "rent",
    };
    expect(Step4Schema.safeParse(ok).success).toBe(true);
    expect(messages(Step4Schema.safeParse({ ...ok, lateFeePercent: "1,5" })).lateFeePercent).toBe(
      "Los punitorios no pueden superar 1 % por día",
    );
    expect(messages(Step4Schema.safeParse({ ...ok, adminFeePercent: "26" })).adminFeePercent).toBe(
      "Los honorarios no pueden superar 25 %",
    );
    expect(step4Body(form({ lateFeePercent: "0,10", adminFeePercent: "5" }))).toMatchObject({
      lateFeeDailyBp: 10,
      adminFeeBp: 500,
    });
  });

  it("cargos programados: monto vacio = variable, periodo final no anterior al inicial", () => {
    const line = {
      kind: "expenses",
      description: "Expensas",
      amount: "",
      fromMonth: "2026-12",
      toMonth: "",
    } as const;
    expect(Step5Schema.safeParse({ depositAmount: "", lineTemplates: [line] }).success).toBe(true);
    const bad = Step5Schema.safeParse({
      depositAmount: "",
      lineTemplates: [{ ...line, toMonth: "2026-10" }],
    });
    expect(messages(bad)["lineTemplates.0.toMonth"]).toBe(
      "El mes final no puede ser anterior al inicial",
    );
    const noDescription = Step5Schema.safeParse({
      depositAmount: "",
      lineTemplates: [{ ...line, description: "  " }],
    });
    expect(noDescription.success).toBe(false);
    expect(
      step5LinesBody(
        form({ lineTemplates: [{ ...line, amount: "12.500", toMonth: "2027-03" }, line] }),
      ).lineTemplates,
    ).toEqual([
      {
        kind: "expenses",
        description: "Expensas",
        amount: 1_250_000,
        fromPeriod: "2026-12-01",
        toPeriod: "2027-03-01",
      },
      {
        kind: "expenses",
        description: "Expensas",
        amount: null,
        fromPeriod: "2026-12-01",
        toPeriod: null,
      },
    ]);
  });

  it("el alta crea el borrador con DNU 70/2023 y monto fijo (se afina en el paso 3)", () => {
    expect(
      createBody(
        form({
          propertyId: uuid(1),
          lesseeId: uuid(2),
          guarantorIds: [uuid(3)],
          startDate: "2026-12-01",
          endDate: "2028-11-30",
          baseRent: "450.000",
          dueDay: "10",
        }),
      ),
    ).toEqual({
      propertyId: uuid(1),
      lesseeId: uuid(2),
      regime: "dnu70_2023",
      startDate: "2026-12-01",
      endDate: "2028-11-30",
      currency: "ARS",
      baseRentAmount: 45_000_000,
      indexType: "none",
      dueDay: 10,
      guarantorIds: [uuid(3)],
    });
  });

  it("un contrato guardado vuelve al formulario con los mismos textos", () => {
    const values = leaseToForm(
      leaseDetail({
        regime: "law27551",
        indexType: "icl",
        adjustEveryMonths: 12,
        indexLagDays: 3,
        lateFeeDailyBp: 10,
        adminFeeBp: 500,
        depositAmount: 45_000_000,
        lineTemplates: [
          {
            id: uuid(9),
            kind: "utilities",
            description: "Agua",
            amount: null,
            fromPeriod: "2026-12-01",
            toPeriod: null,
            reimbursesExpenseId: null,
          },
        ],
      }),
    );
    expect(values).toMatchObject({
      baseRent: "450.000",
      adjustEveryMonths: "12",
      indexLagDays: "3",
      indexLagMonths: "",
      lateFeePercent: "0,10",
      adminFeePercent: "5",
      depositAmount: "450.000",
    });
    expect(values.lineTemplates).toEqual([
      { kind: "utilities", description: "Agua", amount: "", fromMonth: "2026-12", toMonth: "" },
    ]);
    expect(amountOf("450.000")).toBe(45_000_000);
  });
});
