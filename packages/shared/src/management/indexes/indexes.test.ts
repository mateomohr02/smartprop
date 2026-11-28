import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  AdminIndexSeriesDtoSchema,
  AdminIndexValueDtoSchema,
  INDEX_PROVIDER_ERROR_CODES,
  INDEX_VALUE_E6_MAX,
  INDEX_VALUE_MISSING_ALERT_TEMPLATE,
  IndexValueMissingAlertPayloadSchema,
  indexValueMissingAlertIdempotencyKey,
  IndexListQuerySchema,
  IndexObservationSchema,
  IndexSeriesParamSchema,
  IndexValueDtoSchema,
  IndexValueE6Schema,
  IndexValueParamSchema,
  IndexValueUpsertSchema,
  checkIndexValueDate,
  checkIndexValueE6,
  indexValueDateMessage,
  type IndexObservation,
  type IndexProvider,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const NOW = "2026-11-27T12:00:00.000Z";

describe("nivel de un índice (valueE6)", () => {
  it("válido: entero positivo hasta el tope (8,123456 → 8123456)", () => {
    expect(IndexValueE6Schema.safeParse(8_123_456).success).toBe(true);
    expect(IndexValueE6Schema.safeParse(1).success).toBe(true);
    expect(IndexValueE6Schema.safeParse(INDEX_VALUE_E6_MAX).success).toBe(true);
    expect(checkIndexValueE6(106_118_000)).toBeNull();
  });

  it("inválido (L16-05): cero, negativo, decimal, demasiado alto o texto; lleva el código INDEX_VALUE_INVALID", () => {
    for (const bad of [0, -1, 8.5, INDEX_VALUE_E6_MAX + 1]) {
      const result = IndexValueE6Schema.safeParse(bad);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect((result.error.issues[0] as { params?: { code?: string } }).params?.code).toBe(
          "INDEX_VALUE_INVALID",
        );
      }
    }
    expect(IndexValueE6Schema.safeParse("8123456").success).toBe(false);
    expect(IndexValueE6Schema.safeParse(Number.NaN).success).toBe(false);
    const zero = IndexValueE6Schema.safeParse(0);
    if (!zero.success)
      expect(zero.error.issues[0]?.message).toBe("El valor del índice debe ser mayor a cero");
  });
});

describe("fecha de un valor según la serie", () => {
  it("el IPC es el día 1 del mes; el ICL, cualquier día", () => {
    expect(checkIndexValueDate("ipc", "2026-02-01")).toBeNull();
    expect(checkIndexValueDate("ipc", "2026-02-15")).toBe("ipc_not_first_day");
    expect(checkIndexValueDate("icl", "2026-02-15")).toBeNull();
    expect(checkIndexValueDate("icl", "2026-02-01")).toBeNull();
  });

  it("con `today` rechaza una fecha futura", () => {
    expect(checkIndexValueDate("icl", "2026-12-01", { today: "2026-11-27" })).toBe("in_future");
    expect(checkIndexValueDate("icl", "2026-11-27", { today: "2026-11-27" })).toBeNull();
    expect(checkIndexValueDate("ipc", "2026-12-01", { today: "2026-11-27" })).toBe("in_future");
    expect(indexValueDateMessage("in_future")).toBe("La fecha del valor no puede ser futura");
    expect(indexValueDateMessage("ipc_not_first_day")).toBe(
      "El valor del IPC corresponde al día 1 del mes",
    );
  });

  it("una fecha que no existe es un error de programación", () => {
    expect(() => checkIndexValueDate("icl", "2026-02-30")).toThrow(RangeError);
  });
});

describe("rutas y cuerpos de los índices", () => {
  it("serie y fecha de la ruta: válidas; IPC en un día que no es 1 es INDEX_VALUE_INVALID (L16-05)", () => {
    expect(IndexSeriesParamSchema.safeParse({ series: "icl" }).success).toBe(true);
    expect(
      IndexValueParamSchema.safeParse({ series: "ipc", valueDate: "2026-02-01" }).success,
    ).toBe(true);
    expect(
      IndexValueParamSchema.safeParse({ series: "icl", valueDate: "2026-02-17" }).success,
    ).toBe(true);
    const bad = IndexValueParamSchema.safeParse({ series: "ipc", valueDate: "2026-02-17" });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues[0]?.path).toEqual(["valueDate"]);
      expect((bad.error.issues[0] as { params?: { code?: string } }).params?.code).toBe(
        "INDEX_VALUE_INVALID",
      );
    }
  });

  it("serie inexistente o fecha que no existe: inválida", () => {
    const series = IndexSeriesParamSchema.safeParse({ series: "dolar" });
    expect(series.success).toBe(false);
    if (!series.success)
      expect(series.error.issues[0]?.message).toBe("La serie del índice no es válida");
    expect(
      IndexValueParamSchema.safeParse({ series: "icl", valueDate: "2026-02-30" }).success,
    ).toBe(false);
  });

  it("cuerpo de la carga manual: solo valueE6; no acepta source, serie ni quién cargó", () => {
    expect(IndexValueUpsertSchema.safeParse({ valueE6: 9_876_543 }).success).toBe(true);
    expect(IndexValueUpsertSchema.safeParse({ valueE6: 0 }).success).toBe(false);
    expect(IndexValueUpsertSchema.safeParse({}).success).toBe(false);
    // Un campo de más se descarta (no llega a la API): el origen y el usuario no se aceptan del cliente.
    const parsed = IndexValueUpsertSchema.parse({ valueE6: 5, source: "provider", loadedBy: U1 });
    expect(parsed).toEqual({ valueE6: 5 });
  });

  it("rango de la consulta: válido, abierto, o con from posterior a to inválido", () => {
    expect(IndexListQuerySchema.safeParse({}).success).toBe(true);
    expect(IndexListQuerySchema.safeParse({ from: "2026-01-01", to: "2026-12-31" }).success).toBe(
      true,
    );
    expect(IndexListQuerySchema.safeParse({ from: "2026-01-01", to: "2026-01-01" }).success).toBe(
      true,
    );
    expect(IndexListQuerySchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(
      false,
    );
    expect(IndexListQuerySchema.safeParse({ from: "2026-13-01" }).success).toBe(false);
  });
});

describe("DTOs de índices", () => {
  const value = {
    series: "ipc",
    valueDate: "2026-02-01",
    valueE6: 106_118_000,
    source: "provider",
    updatedAt: NOW,
  };

  it("el valor público no lleva quién lo cargó; el del backoffice sí", () => {
    expect(IndexValueDtoSchema.safeParse(value).success).toBe(true);
    expect(collectKeys(IndexValueDtoSchema)).not.toContain("loadedBy");
    expect(AdminIndexValueDtoSchema.safeParse({ ...value, loadedBy: null }).success).toBe(true);
    expect(
      AdminIndexValueDtoSchema.safeParse({ ...value, source: "manual", loadedBy: U1 }).success,
    ).toBe(true);
    expect(AdminIndexValueDtoSchema.safeParse(value).success).toBe(false); // falta loadedBy
  });

  it("la serie del backoffice lleva el último valor del proveedor (o nulo)", () => {
    expect(
      AdminIndexSeriesDtoSchema.safeParse({
        series: "ipc",
        values: [{ ...value, loadedBy: null }],
        lastProviderValueDate: "2026-02-01",
      }).success,
    ).toBe(true);
    expect(
      AdminIndexSeriesDtoSchema.safeParse({
        series: "icl",
        values: [],
        lastProviderValueDate: null,
      }).success,
    ).toBe(true);
    expect(
      AdminIndexSeriesDtoSchema.safeParse({ series: "icl", values: [], lastProviderValueDate: "x" })
        .success,
    ).toBe(false);
  });

  it("un valor con origen inexistente o nivel no entero no pasa", () => {
    expect(IndexValueDtoSchema.safeParse({ ...value, source: "scraper" }).success).toBe(false);
    expect(IndexValueDtoSchema.safeParse({ ...value, valueE6: 1.5 }).success).toBe(false);
  });
});

describe("tipos de IndexProvider", () => {
  it("los códigos de error del proveedor", () => {
    expect([...INDEX_PROVIDER_ERROR_CODES]).toEqual(["unavailable", "invalid_response"]);
  });

  it("un proveedor falso cumple la interfaz y devuelve observaciones bigint", async () => {
    const observations: IndexObservation[] = [
      { series: "icl", valueDate: "2026-03-01", valueE6: 8_123_456n },
    ];
    const fake: IndexProvider = { fetch: async () => observations };
    const result = await fake.fetch("icl", { from: "2026-03-01", to: "2026-03-01" });
    expect(result).toEqual(observations);
  });

  it("IndexObservationSchema: válida; inválida con nivel ≤ 0, tope superado o IPC fuera del día 1", () => {
    const ok = { series: "ipc", valueDate: "2026-02-01", valueE6: 106_118_000n };
    expect(IndexObservationSchema.safeParse(ok).success).toBe(true);
    expect(
      IndexObservationSchema.safeParse({ ...ok, series: "icl", valueDate: "2026-02-17" }).success,
    ).toBe(true);
    expect(IndexObservationSchema.safeParse({ ...ok, valueE6: 0n }).success).toBe(false);
    expect(IndexObservationSchema.safeParse({ ...ok, valueE6: -5n }).success).toBe(false);
    expect(IndexObservationSchema.safeParse({ ...ok, valueE6: 10n ** 16n }).success).toBe(false);
    expect(IndexObservationSchema.safeParse({ ...ok, valueDate: "2026-02-17" }).success).toBe(
      false,
    );
    expect(IndexObservationSchema.safeParse({ ...ok, valueE6: 5 }).success).toBe(false); // number, no bigint
  });
});

describe("aviso de indice faltante (O-38)", () => {
  it("el payload acepta solo la plantilla y la serie, y la clave es por serie y fecha esperada", () => {
    const ok = { template: INDEX_VALUE_MISSING_ALERT_TEMPLATE, kind: "icl" };
    expect(IndexValueMissingAlertPayloadSchema.safeParse(ok).success).toBe(true);
    expect(IndexValueMissingAlertPayloadSchema.safeParse({ ...ok, kind: "ipc" }).success).toBe(
      true,
    );
    expect(IndexValueMissingAlertPayloadSchema.safeParse({ ...ok, kind: "dolar" }).success).toBe(
      false,
    );
    expect(IndexValueMissingAlertPayloadSchema.safeParse({ ...ok, tenantId: "x" }).success).toBe(
      false,
    );
    expect(IndexValueMissingAlertPayloadSchema.safeParse({ kind: "icl" }).success).toBe(false);
    expect(indexValueMissingAlertIdempotencyKey({ series: "ipc", valueDate: "2026-10-01" })).toBe(
      "index-missing:ipc:2026-10-01:notify-admin",
    );
  });
});
