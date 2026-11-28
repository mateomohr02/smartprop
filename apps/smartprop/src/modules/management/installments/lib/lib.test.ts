import { describe, expect, it } from "vitest";
import { line, uuid } from "@/test/management-gm3";
import {
  LinesFormSchema,
  formFieldOfLineError,
  formToPayload,
  formTotal,
  linesToForm,
  payloadProblem,
} from "./lines-form";
import { apiInstallmentQuery, installmentListHref, parseInstallmentSearch } from "./list-query";

const base = {
  kind: "rent" as const,
  description: "Alquiler",
  amount: "450000,00",
  templateId: null,
  reimbursesExpenseId: null,
};

describe("cuotas · formulario de líneas", () => {
  it("precarga el monto sin signo, vacío si falta, ordenado por posición", () => {
    const form = linesToForm([
      line(2, { kind: "discount", description: "Bonificación", amount: -5_000_000 }),
      line(1),
      line(3, { kind: "expenses", description: "Expensas", amount: null, templateId: uuid(60) }),
    ]);
    expect(form.lines.map((l) => [l.description, l.amount])).toEqual([
      ["Alquiler", "450000,00"],
      ["Bonificación", "50000,00"],
      ["Expensas", ""],
    ]);
    expect(form.lines[2]?.templateId).toBe(uuid(60));
  });

  it("valida el monto de cada línea: obligatorio, formato y mayor a cero", () => {
    const result = LinesFormSchema.safeParse({
      lines: [
        { ...base, amount: "" },
        { ...base, amount: "12,345" },
        { ...base, amount: "0" },
        { ...base, amount: "abc" },
        { ...base },
      ],
    });
    expect(result.success).toBe(false);
    const byIndex = new Map(
      (result.error?.issues ?? []).map((i) => [i.path[1] as number, i.message]),
    );
    expect(byIndex.get(0)).toBe("Cargá el monto");
    expect(byIndex.get(1)).toMatch(/no es válido/);
    expect(byIndex.get(2)).toBe("El monto debe ser mayor a cero");
    expect(byIndex.get(3)).toMatch(/no es válido/);
    expect(byIndex.has(4)).toBe(false);
  });

  it("exige descripción y al menos una línea", () => {
    expect(LinesFormSchema.safeParse({ lines: [] }).success).toBe(false);
    expect(LinesFormSchema.safeParse({ lines: [{ ...base, description: "  " }] }).success).toBe(
      false,
    );
  });

  it("arma el cuerpo con enteros en la unidad mínima y el descuento en negativo", () => {
    const payload = formToPayload({
      lines: [
        base,
        { ...base, kind: "discount", description: "Bonificación", amount: "50.000,50" },
        {
          ...base,
          kind: "expenses",
          description: " Expensas ",
          amount: "1234",
          templateId: uuid(60),
        },
      ],
    }) as {
      lines: { kind: string; description: string; amount: number; templateId: string | null }[];
    };
    expect(payload.lines.map((l) => l.amount)).toEqual([45_000_000, -5_000_050, 123_400]);
    expect(payload.lines[2]).toMatchObject({ description: "Expensas", templateId: uuid(60) });
    expect(payloadProblem(payload)).toBeNull();
  });

  it("el schema compartido detecta un total negativo antes de enviar", () => {
    const payload = formToPayload({
      lines: [
        { ...base, amount: "100,00" },
        { ...base, kind: "discount", description: "Bonificación", amount: "500,00" },
      ],
    });
    expect(payloadProblem(payload)).toBe("El total de la cuota no puede ser negativo");
  });

  it("suma con signo y marca lo que falta, sin pasar por float", () => {
    expect(
      formTotal([
        base,
        { ...base, kind: "discount", amount: "50000,00" },
        { ...base, kind: "expenses", amount: "" },
      ]),
    ).toEqual({ total: 40_000_000n, hasMissing: true });
    expect(
      formTotal([
        { ...base, amount: "0,10" },
        { ...base, amount: "0,20" },
      ]),
    ).toEqual({
      total: 30n,
      hasMissing: false,
    });
  });

  it("ubica el error por campo de la API en el campo del formulario", () => {
    expect(formFieldOfLineError("lines.2.amount")).toBe("lines.2.amount");
    expect(formFieldOfLineError("lines.0.templateId")).toBeNull();
    expect(formFieldOfLineError("lines")).toBeNull();
  });
});

describe("cuotas · filtros de la URL", () => {
  it("ignora valores inválidos y arma las consultas", () => {
    expect(parseInstallmentSearch({ estado: "otro", pagina: "-3" })).toEqual({
      filters: { status: "" },
      page: 1,
    });
    expect(parseInstallmentSearch({ estado: "draft", pagina: "2" })).toEqual({
      filters: { status: "draft" },
      page: 2,
    });
    expect(apiInstallmentQuery(uuid(1), { status: "draft" }, 2)).toBe(
      `?contractId=${uuid(1)}&status=draft&page=2`,
    );
    expect(installmentListHref(uuid(1), { status: "draft" }, 2)).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cuotas?estado=draft&pagina=2`,
    );
    expect(installmentListHref(uuid(1), { status: "" })).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cuotas`,
    );
  });
});
