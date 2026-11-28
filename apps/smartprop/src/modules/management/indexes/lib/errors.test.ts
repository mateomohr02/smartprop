import { describe, expect, it } from "vitest";
import { describeIndexFailure } from "./errors";
import { parseIndexSearch, indexesHref } from "./search";
import { buildIndexLoadSchema } from "../schemas/index-load.schema";

const fail = (over: Partial<Parameters<typeof describeIndexFailure>[0]>) => ({
  kind: "unknown" as const,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

describe("describeIndexFailure · errores de la API en español", () => {
  it("INDEX_VALUE_INVALID del valor se muestra junto al campo del valor", () => {
    const view = describeIndexFailure(
      fail({
        kind: "validation",
        code: "INDEX_VALUE_INVALID",
        message: "El valor del índice debe ser mayor a cero",
        fieldErrors: [{ field: "valueE6", message: "El valor del índice debe ser mayor a cero" }],
      }),
    );
    expect(view).toEqual({
      fields: { value: "El valor del índice debe ser mayor a cero" },
      general: null,
    });
  });

  it("INDEX_VALUE_INVALID de la fecha (IPC fuera del dia 1, futura) va al campo fecha", () => {
    const view = describeIndexFailure(
      fail({
        kind: "validation",
        code: "INDEX_VALUE_INVALID",
        message: "El valor del IPC corresponde al día 1 del mes",
        fieldErrors: [
          { field: "valueDate", message: "El valor del IPC corresponde al día 1 del mes" },
        ],
      }),
    );
    expect(view.fields.valueDate).toBe("El valor del IPC corresponde al día 1 del mes");
    expect(view.general).toBeNull();
  });

  it("VALIDATION_ERROR con un campo desconocido va al aviso general", () => {
    const view = describeIndexFailure(
      fail({
        kind: "validation",
        code: "VALIDATION_ERROR",
        fieldErrors: [{ field: "series", message: "La serie del índice no es válida" }],
      }),
    );
    expect(view).toEqual({ fields: {}, general: "La serie del índice no es válida" });
  });

  it("una validacion sin campos usa el texto de la API o uno propio", () => {
    expect(
      describeIndexFailure(fail({ kind: "validation", code: "INDEX_VALUE_INVALID", message: "" }))
        .general,
    ).toBe("El valor o la fecha no son válidos para este índice.");
  });

  it.each([
    ["forbidden", "No tenés permiso para esta acción."],
    ["rate_limited", "Hiciste demasiadas acciones seguidas. Esperá un momento y probá de nuevo."],
    ["unavailable", "No pudimos conectarnos con el servidor. Probá de nuevo en un momento."],
    ["unknown", undefined],
  ] as const)("%s usa el texto del backoffice, no el de la API", (kind, text) => {
    const view = describeIndexFailure(fail({ kind }));
    expect(view.fields).toEqual({});
    expect(view.general).not.toBe("texto de la API");
    if (text) expect(view.general).toBe(text);
  });
});

describe("buildIndexLoadSchema", () => {
  const today = "2026-11-27";

  it("convierte el texto a valueE6 y normaliza el mes del IPC al dia 1", () => {
    const ipc = buildIndexLoadSchema("ipc", today).safeParse({
      valueDate: "2026-10",
      value: "7123,456789",
    });
    expect(ipc.success && ipc.data).toEqual({ valueDate: "2026-10-01", valueE6: 7_123_456_789 });
    const icl = buildIndexLoadSchema("icl", today).safeParse({
      valueDate: "2026-11-24",
      value: "8.5",
    });
    expect(icl.success && icl.data).toEqual({ valueDate: "2026-11-24", valueE6: 8_500_000 });
  });

  it("rechaza fecha futura, IPC en un dia distinto del 1 y fecha vacia o inexistente", () => {
    const messages = (series: "icl" | "ipc", valueDate: string) => {
      const result = buildIndexLoadSchema(series, today).safeParse({ valueDate, value: "8,5" });
      return result.success ? [] : result.error.issues.map((issue) => issue.message);
    };
    expect(messages("icl", "2026-11-28")).toEqual(["La fecha del valor no puede ser futura"]);
    expect(messages("ipc", "2026-11-15")).toEqual([
      "El valor del IPC corresponde al día 1 del mes",
    ]);
    expect(messages("ipc", "2026-12")).toEqual(["La fecha del valor no puede ser futura"]);
    expect(messages("icl", "")).toEqual(["Elegí la fecha del valor."]);
    expect(messages("icl", "2026-02-31")).toEqual(["La fecha no es válida."]);
  });

  it("informa el error del valor en español", () => {
    const run = (value: string) => {
      const result = buildIndexLoadSchema("icl", today).safeParse({
        valueDate: "2026-11-24",
        value,
      });
      return result.success ? [] : result.error.issues.map((issue) => issue.message);
    };
    expect(run("-1")).toEqual(["El valor no puede ser negativo."]);
    expect(run("8,1234567")).toEqual(["El valor admite hasta 6 decimales."]);
    expect(run("")).toEqual(["Ingresá el valor del índice."]);
  });
});

describe("parseIndexSearch", () => {
  it("usa ICL y 24 meses si la URL no trae nada valido", () => {
    const search = parseIndexSearch({ serie: "x", desde: "no", hasta: "2026-13-40" }, "2026-11-27");
    expect(search).toMatchObject({
      series: "icl",
      from: "2024-11-27",
      to: undefined,
      fromParam: "",
      toParam: "",
    });
  });

  it("toma la serie y el rango validos, e ignora un rango invertido", () => {
    expect(
      parseIndexSearch({ serie: "ipc", desde: "2026-01-01", hasta: "2026-06-30" }, "2026-11-27"),
    ).toMatchObject({
      series: "ipc",
      from: "2026-01-01",
      to: "2026-06-30",
    });
    expect(
      parseIndexSearch({ desde: "2026-06-30", hasta: "2026-01-01" }, "2026-11-27").fromParam,
    ).toBe("");
  });

  it("arma el enlace conservando la serie y el rango", () => {
    expect(indexesHref("ipc", { fromParam: "2026-01-01", toParam: "" })).toBe(
      "/admin/indices?serie=ipc&desde=2026-01-01",
    );
  });
});
