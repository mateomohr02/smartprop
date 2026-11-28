import { describe, expect, it } from "vitest";
import { uuid } from "@/test/management-gm3";
import { formatFactor, formatIndexLevel, formatScaled, formatVariation } from "./format";
import { manualFormSchema, manualPayload, skipPayload } from "./forms";
import { adjustmentListHref, apiAdjustmentQuery, parseAdjustmentSearch } from "./list-query";
import { failureText, shouldRefresh } from "../messages";

describe("ajustes · formato de índices (enteros escalados, sin float)", () => {
  it("formatea niveles, factor y variación", () => {
    expect(formatIndexLevel(1_061_180_000)).toBe("1.061,18");
    expect(formatIndexLevel(1_234_567_890)).toBe("1.234,56789");
    expect(formatFactor(1_061_180)).toBe("1,06118");
    expect(formatFactor(1_000_000)).toBe("1,00");
    expect(formatVariation(1_061_180)).toBe("+6,118 %");
    expect(formatVariation(980_000)).toBe("-2,00 %");
    expect(formatVariation(1_000_000)).toBe("0,00 %");
    expect(formatScaled(5n, 6)).toBe("0,000005");
  });
});

describe("ajustes · formulario manual", () => {
  const schema = manualFormSchema(45_000_000);
  const ok = { amount: "480000", note: "Acuerdo escalonado", acknowledge: false };

  it("acepta un monto mayor al vigente y arma el cuerpo sin confirmación de baja", () => {
    const parsed = schema.safeParse(ok);
    expect(parsed.success).toBe(true);
    expect(manualPayload(ok, 45_000_000)).toEqual({
      manualAmount: 48_000_000,
      note: "Acuerdo escalonado",
    });
  });

  it("una baja exige la confirmación explícita y la envía", () => {
    const low = { ...ok, amount: "400000,50" };
    const res = schema.safeParse(low);
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["acknowledge"]);
    expect(schema.safeParse({ ...low, acknowledge: true }).success).toBe(true);
    expect(manualPayload({ ...low, acknowledge: true }, 45_000_000)).toMatchObject({
      manualAmount: 40_000_050,
      acknowledgeDecrease: true,
    });
  });

  it("valida monto y nota (obligatoria, hasta 140)", () => {
    const messages = (value: unknown) =>
      (schema.safeParse(value).error?.issues ?? []).map((i) => i.message);
    expect(messages({ ...ok, amount: "" })).toContain("Cargá el monto nuevo");
    expect(messages({ ...ok, amount: "1,234" })).toEqual([expect.stringMatching(/no es válido/)]);
    expect(messages({ ...ok, amount: "0" })).toContain("El monto debe ser mayor a cero");
    expect(messages({ ...ok, note: "  " })).toContain("Escribí una nota para dejar constancia");
    expect(messages({ ...ok, note: "x".repeat(141) })).toEqual([
      expect.stringMatching(/140 caracteres/),
    ]);
  });

  it("omitir manda la nota solo si se escribió", () => {
    expect(skipPayload({ reason: "other", note: "  " })).toEqual({ reason: "other" });
    expect(skipPayload({ reason: "other", note: " ya lo hablamos " })).toEqual({
      reason: "other",
      note: "ya lo hablamos",
    });
  });
});

describe("ajustes · filtros de la URL y errores", () => {
  it("ignora valores inválidos y arma las consultas", () => {
    expect(parseAdjustmentSearch({ estado: "x", contrato: "no-es-uuid", pagina: "0" })).toEqual({
      filters: { status: "", contractId: "" },
      page: 1,
    });
    const parsed = parseAdjustmentSearch({ estado: "proposed", contrato: uuid(1), pagina: "3" });
    expect(parsed).toEqual({ filters: { status: "proposed", contractId: uuid(1) }, page: 3 });
    expect(apiAdjustmentQuery(parsed.filters, 3)).toBe(
      `?status=proposed&contractId=${uuid(1)}&page=3`,
    );
    expect(adjustmentListHref(parsed.filters, 3)).toBe(
      `/panel/gestion/ajustes?estado=proposed&contrato=${uuid(1)}&pagina=3`,
    );
    expect(adjustmentListHref({ status: "", contractId: "" })).toBe("/panel/gestion/ajustes");
  });

  it("cada código de la API tiene su texto en español", () => {
    expect(failureText("conflict", "INDEX_MISSING", "x")).toMatch(/falta un valor del índice/i);
    expect(failureText("conflict", "INDEX_CHANGED", "x")).toMatch(/índice cambió/i);
    expect(failureText("conflict", "ADJUSTMENT_PERIOD_ISSUED", "x")).toMatch(/ya se emitió/);
    expect(failureText("conflict", "INVALID_TRANSITION", "x")).toMatch(/ya resolvió/);
    expect(failureText("conflict", "ADJUSTMENT_ORDER", "Hay un ajuste anterior sin resolver")).toBe(
      "Hay un ajuste anterior sin resolver",
    );
    expect(failureText("conflict", "ADJUSTMENT_ORDER", "")).toMatch(/tiene que resolverse antes/);
    expect(failureText("validation", undefined, "x", ["acknowledgeDecrease"])).toMatch(
      /baja el alquiler/,
    );
    expect(failureText("forbidden", undefined, "")).toMatch(/No tenés permiso/);
    expect(failureText("unavailable", undefined, "")).toMatch(/No pudimos conectarnos/);
  });

  it("vuelve a leer el ajuste cuando cambió el índice o lo resolvió otra persona", () => {
    expect(shouldRefresh("INDEX_CHANGED")).toBe(true);
    expect(shouldRefresh("INVALID_TRANSITION")).toBe(true);
    expect(shouldRefresh("ADJUSTMENT_ORDER")).toBe(false);
    expect(shouldRefresh(undefined)).toBe(false);
  });
});
