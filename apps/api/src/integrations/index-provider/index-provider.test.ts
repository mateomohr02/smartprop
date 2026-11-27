import { IndexObservationSchema, type IndexSeries } from "@smartprop/shared";
import { describe, expect, it, vi } from "vitest";
import {
  BcraIndexProvider,
  FakeIndexProvider,
  IndecIndexProvider,
  IndexProviderError,
  addDays,
  BOM,
  addMonths,
  createIndexProviders,
  expectedBy,
  isOverdue,
  normalizeDate,
  overdueExpectedValues,
  parseBcraIclPage,
  parseDecimalE6,
  parseIndecIpc,
  type IndexProvider,
} from "./index.js";
import {
  BCRA_ERROR_SAMPLE,
  BCRA_V2_SAMPLE,
  BCRA_V3_SAMPLE,
  INDEC_CSV_BOM_CRLF,
  INDEC_CSV_SAMPLE,
  INDEC_CSV_SEMICOLON,
  XLS_MAGIC,
} from "./fixtures.js";

const ICL_URL = "https://fuente-bcra.example.test/estadisticas/v3.0/monetarias/40";
const IPC_URL =
  "https://fuente-indec.example.test/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26";

async function failure(op: Promise<unknown>): Promise<IndexProviderError> {
  try {
    await op;
  } catch (error) {
    expect(error).toBeInstanceOf(IndexProviderError);
    return error as IndexProviderError;
  }
  throw new Error("se esperaba un IndexProviderError");
}

function respond(body: string, init: ResponseInit = {}): typeof fetch {
  return vi.fn().mockImplementation(() => Promise.resolve(new Response(body, init))) as never;
}

describe("parseDecimalE6", () => {
  it("convierte a millonesimos sin pasar por float", () => {
    expect(parseDecimalE6("8,123456")).toBe(8_123_456n);
    expect(parseDecimalE6("8.123456")).toBe(8_123_456n);
    expect(parseDecimalE6("3533.19")).toBe(3_533_190_000n);
    expect(parseDecimalE6("7")).toBe(7_000_000n);
    expect(parseDecimalE6(" 8,1 ")).toBe(8_100_000n);
    expect(parseDecimalE6("0,000001")).toBe(1n);
  });

  it("separador de miles y decimal: el ultimo es el decimal", () => {
    expect(parseDecimalE6("1.234,56")).toBe(1_234_560_000n);
    expect(parseDecimalE6("1,234.56")).toBe(1_234_560_000n);
    expect(parseDecimalE6("1.234.567")).toBe(1_234_567_000_000n);
    expect(parseDecimalE6("1.234.567,89")).toBe(1_234_567_890_000n);
  });

  it("redondea a 6 decimales (mitad hacia arriba)", () => {
    expect(parseDecimalE6("1,0000005")).toBe(1_000_001n);
    expect(parseDecimalE6("1,0000004")).toBe(1_000_000n);
    expect(parseDecimalE6("4912.7001")).toBe(4_912_700_100n);
  });

  it("rechaza lo que no es un nivel positivo bien escrito", () => {
    for (const bad of [
      "",
      " ",
      "-1",
      "+1",
      "1e5",
      "abc",
      "0",
      "0,0",
      "1,2,3",
      "1.2.3",
      "1,234,56",
      "1,234.5,6",
      "12,",
      ",5",
      "NaN",
      "1 2,x",
    ]) {
      expect(parseDecimalE6(bad), bad).toBeNull();
    }
  });

  it("respeta el tope de un nivel (10^9)", () => {
    expect(parseDecimalE6("1000000000")).toBe(1_000_000_000_000_000n);
    expect(parseDecimalE6("1000000000,000001")).toBeNull();
  });
});

describe("fechas", () => {
  it("normalizeDate acepta ISO, YYYY-MM y DD/MM/YYYY; nunca adivina", () => {
    expect(normalizeDate("2024-03-01")).toBe("2024-03-01");
    expect(normalizeDate("2024-03-01T00:00:00Z")).toBe("2024-03-01");
    expect(normalizeDate("2024-03")).toBe("2024-03-01");
    expect(normalizeDate("1/3/2024")).toBe("2024-03-01");
    expect(normalizeDate("29/02/2024")).toBe("2024-02-29");
    for (const bad of [
      "",
      "2023-02-29",
      "2024-13-01",
      "31/04/2024",
      "03/2024",
      "ayer",
      "2024-3-1",
    ]) {
      expect(normalizeDate(bad), bad).toBeNull();
    }
  });

  it("addDays y addMonths cruzan anio bisiesto y fin de anio", () => {
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2024-02-29", 1)).toBe("2024-03-01");
    expect(addDays("2023-02-28", 1)).toBe("2023-03-01");
    expect(addDays("2024-12-31", 1)).toBe("2025-01-01");
    expect(addDays("2025-01-01", -1)).toBe("2024-12-31");
    expect(addMonths("2024-12-01", 1)).toBe("2025-01-01");
    expect(addMonths("2025-01-01", -1)).toBe("2024-12-01");
    expect(addMonths("2025-01-01", -13)).toBe("2023-12-01");
  });
});

describe("plazos O-35", () => {
  it("ICL: el dia D se espera hasta D+3 (bisiesto y fin de anio)", () => {
    expect(expectedBy("icl", "2024-03-10")).toBe("2024-03-13");
    expect(expectedBy("icl", "2024-02-27")).toBe("2024-03-01");
    expect(expectedBy("icl", "2023-02-27")).toBe("2023-03-02");
    expect(expectedBy("icl", "2024-12-30")).toBe("2025-01-02");
    expect(isOverdue("icl", "2024-03-10", "2024-03-13")).toBe(false);
    expect(isOverdue("icl", "2024-03-10", "2024-03-14")).toBe(true);
  });

  it("IPC: el mes M se espera hasta el 20 de M+1 (diciembre vence en enero)", () => {
    expect(expectedBy("ipc", "2024-01-01")).toBe("2024-02-20");
    expect(expectedBy("ipc", "2024-12-01")).toBe("2025-01-20");
    expect(isOverdue("ipc", "2024-11-01", "2024-12-20")).toBe(false);
    expect(isOverdue("ipc", "2024-11-01", "2024-12-21")).toBe(true);
    expect(isOverdue("ipc", "2024-12-01", "2025-01-20")).toBe(false);
    expect(isOverdue("ipc", "2024-12-01", "2025-01-21")).toBe(true);
  });

  it("overdueExpectedValues solo trae lo vencido", () => {
    const ipc = (today: string) =>
      overdueExpectedValues(today, { series: ["ipc"], ipcLookbackMonths: 2 }).map(
        (e) => e.valueDate,
      );
    expect(ipc("2024-12-20")).toEqual(["2024-10-01", "2024-09-01"]);
    expect(ipc("2024-12-21")).toEqual(["2024-11-01", "2024-10-01"]);
    expect(ipc("2025-01-20")).toEqual(["2024-11-01", "2024-10-01"]);
    expect(ipc("2025-01-21")).toEqual(["2024-12-01", "2024-11-01"]);
    const icl = (today: string) =>
      overdueExpectedValues(today, { series: ["icl"], iclLookbackDays: 3 }).map((e) => e.valueDate);
    expect(icl("2024-03-01")).toEqual(["2024-02-26", "2024-02-25", "2024-02-24"]);
    expect(icl("2023-03-01")).toEqual(["2023-02-25", "2023-02-24", "2023-02-23"]);
    expect(icl("2025-01-02")).toEqual(["2024-12-29", "2024-12-28", "2024-12-27"]);
  });
});

describe("parseBcraIclPage (ICL del BCRA)", () => {
  it("v3: lee `detalle`, valor numerico o con coma, sin float", () => {
    const page = parseBcraIclPage(BCRA_V3_SAMPLE);
    expect(page.count).toBe(5);
    expect(page.rows).toBe(5);
    expect(page.observations).toEqual([
      { series: "icl", valueDate: "2024-02-29", valueE6: 8_100_000n },
      { series: "icl", valueDate: "2024-03-01", valueE6: 8_120_000n },
      { series: "icl", valueDate: "2024-03-02", valueE6: 8_130_000n },
      { series: "icl", valueDate: "2024-03-03", valueE6: 8_145_600n },
      { series: "icl", valueDate: "2024-03-04", valueE6: 8_160_000n },
    ]);
  });

  it("v2: filas planas; tolera BOM", () => {
    const page = parseBcraIclPage(`${BOM}${BCRA_V2_SAMPLE}`);
    expect(page.observations.map((o) => o.valueDate)).toEqual(["2024-03-01", "2024-03-02"]);
    expect(page.count).toBeUndefined();
  });

  it("una respuesta sin filas es valida (no hay valores en el rango)", () => {
    expect(parseBcraIclPage('{"status":200,"results":[]}').observations).toEqual([]);
    expect(
      parseBcraIclPage('{"status":200,"results":[{"idVariable":40,"detalle":[]}]}').observations,
    ).toEqual([]);
  });

  it("deduplica un dia repetido con el mismo valor; con otro valor es invalido", () => {
    const same = JSON.stringify({
      results: [
        {
          detalle: [
            { fecha: "2024-03-01", valor: 8.1 },
            { fecha: "2024-03-01", valor: 8.1 },
          ],
        },
      ],
    });
    expect(parseBcraIclPage(same).observations).toHaveLength(1);
    const different = JSON.stringify({
      results: [
        {
          detalle: [
            { fecha: "2024-03-01", valor: 8.1 },
            { fecha: "2024-03-01", valor: 8.2 },
          ],
        },
      ],
    });
    expect(() => parseBcraIclPage(different)).toThrow(IndexProviderError);
  });

  it.each([
    ["no es JSON", "<html><body>Mantenimiento</body></html>"],
    ["xls", `${XLS_MAGIC}\u0000\u0000`],
    ["vacio", ""],
    ["error de la API", BCRA_ERROR_SAMPLE],
    ["status de error con results", '{"status":500,"results":[]}'],
    ["results no es lista", '{"status":200,"results":{}}'],
    ["sin fecha", '{"results":[{"valor":8.1}]}'],
    ["fecha invalida", '{"results":[{"fecha":"2024-02-30","valor":8.1}]}'],
    ["valor nulo", '{"results":[{"fecha":"2024-03-01","valor":null}]}'],
    ["valor cero", '{"results":[{"fecha":"2024-03-01","valor":0}]}'],
    ["valor negativo", '{"results":[{"fecha":"2024-03-01","valor":-8.1}]}'],
    ["valor con exponente", '{"results":[{"fecha":"2024-03-01","valor":1e-7}]}'],
    ["valor texto", '{"results":[{"fecha":"2024-03-01","valor":"ocho"}]}'],
    ["fila que no es objeto", '{"results":[5]}'],
  ])("invalid_response: %s", (_name, body) => {
    try {
      parseBcraIclPage(body);
      throw new Error("deberia haber fallado");
    } catch (error) {
      expect(error).toBeInstanceOf(IndexProviderError);
      expect((error as IndexProviderError).code).toBe("invalid_response");
    }
  });
});

describe("parseIndecIpc (IPC del INDEC)", () => {
  it("lee el CSV de la serie (nivel por mes, dia 1)", () => {
    expect(parseIndecIpc(INDEC_CSV_SAMPLE)).toEqual([
      { series: "ipc", valueDate: "2023-12-01", valueE6: 3_533_190_000n },
      { series: "ipc", valueDate: "2024-01-01", valueE6: 4_047_800_000n },
      { series: "ipc", valueDate: "2024-02-01", valueE6: 4_504_990_000n },
      { series: "ipc", valueDate: "2024-03-01", valueE6: 4_912_700_100n },
    ]);
  });

  it("tolera BOM y CRLF, y omite el mes sin publicar", () => {
    expect(parseIndecIpc(INDEC_CSV_BOM_CRLF).map((o) => o.valueDate)).toEqual([
      "2024-01-01",
      "2024-02-01",
    ]);
  });

  it("tolera `;`, comillas, coma decimal con miles y DD/MM/YYYY", () => {
    expect(parseIndecIpc(INDEC_CSV_SEMICOLON)).toEqual([
      { series: "ipc", valueDate: "2024-01-01", valueE6: 4_047_800_000n },
      { series: "ipc", valueDate: "2024-02-01", valueE6: 4_504_990_000n },
    ]);
  });

  it("YYYY-MM, filas vacias y marcas de «sin dato»", () => {
    const ok = [
      "fecha,valor",
      "",
      '2024-01,"100,5"',
      "2024-02,s/d",
      "2024-03,///",
      "2024-04,-",
      "",
    ].join("\n");
    expect(parseIndecIpc(ok)).toEqual([
      { series: "ipc", valueDate: "2024-01-01", valueE6: 100_500_000n },
    ]);
  });

  it("solo encabezado: sin filas", () => {
    expect(parseIndecIpc("indice_tiempo,ipc\n")).toEqual([]);
  });

  it("mas de dos columnas exige valueColumn (no adivina el nivel general)", () => {
    const csv = "indice_tiempo,ipc_nivel_general,ipc_regional\n2024-01-01,10,20\n";
    expect(() => parseIndecIpc(csv)).toThrow(IndexProviderError);
    expect(parseIndecIpc(csv, { valueColumn: "ipc_regional" })[0]!.valueE6).toBe(20_000_000n);
    expect(() => parseIndecIpc(csv, { valueColumn: "otra" })).toThrow(IndexProviderError);
  });

  it("dos valores distintos para un mes: invalido; iguales: se deduplica", () => {
    expect(parseIndecIpc("t,v\n2024-01-01,10\n2024-01-01,10\n")).toHaveLength(1);
    expect(() => parseIndecIpc("t,v\n2024-01-01,10\n2024-01-01,11\n")).toThrow(IndexProviderError);
  });

  it.each([
    ["HTML", "<!doctype html><html></html>"],
    ["xls", `${XLS_MAGIC}\u0000`],
    ["vacio", ""],
    ["sin encabezado", "2024-01-01,10\n2024-02-01,11\n"],
    ["una sola columna", "valor\n10\n"],
    ["fecha invalida", "t,v\n2024-02-30,10\n"],
    ["fecha que no es dia 1", "t,v\n2024-01-15,10\n"],
    ["valor invalido", "t,v\n2024-01-01,diez\n"],
    ["valor cero", "t,v\n2024-01-01,0\n"],
    ["valor negativo", "t,v\n2024-01-01,-5\n"],
    ["comillas sin cerrar", 't,v\n"2024-01-01,10\n'],
  ])("invalid_response: %s", (_name, body) => {
    try {
      parseIndecIpc(body);
      throw new Error("deberia haber fallado");
    } catch (error) {
      expect(error).toBeInstanceOf(IndexProviderError);
      expect((error as IndexProviderError).code).toBe("invalid_response");
    }
  });
});

describe("BcraIndexProvider", () => {
  const range = { from: "2024-03-01", to: "2024-03-03" };

  it("pide el rango con GET, sin seguir redirecciones, y filtra a lo pedido", async () => {
    const fetchImpl = respond(BCRA_V3_SAMPLE);
    const provider = new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl });
    const result = await provider.fetch("icl", range);
    expect(result.map((o) => o.valueDate)).toEqual(["2024-03-01", "2024-03-02", "2024-03-03"]);
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0]! as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://fuente-bcra.example.test");
    expect(parsed.searchParams.get("desde")).toBe("2024-03-01");
    expect(parsed.searchParams.get("hasta")).toBe("2024-03-03");
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("pagina mientras la fuente declare mas filas", async () => {
    const page = (offset: number, rows: number, count: number) =>
      JSON.stringify({
        status: 200,
        metadata: { resultset: { count, offset, limit: 1000 } },
        results: [
          {
            idVariable: 40,
            detalle: Array.from({ length: rows }, (_, i) => ({
              fecha: addDays("2024-01-01", offset + i),
              valor: 8 + (offset + i) / 1000,
            })),
          },
        ],
      });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(page(0, 1000, 1200)))
      .mockResolvedValueOnce(new Response(page(1000, 200, 1200)));
    const provider = new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: fetchImpl as never });
    const result = await provider.fetch("icl", { from: "2024-01-01", to: "2027-12-31" });
    expect(result).toHaveLength(1200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(new URL(fetchImpl.mock.calls[1]![0] as string).searchParams.get("offset")).toBe("1000");
  });

  it("una pagina con valores distintos para el mismo dia es invalid_response", async () => {
    const body = (valor: number) =>
      JSON.stringify({
        metadata: { resultset: { count: 2, offset: 0, limit: 1 } },
        results: [{ detalle: [{ fecha: "2024-03-01", valor }] }],
      });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(body(8.1)))
      .mockResolvedValueOnce(new Response(body(8.2)));
    const provider = new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: fetchImpl as never });
    expect((await failure(provider.fetch("icl", range))).code).toBe("invalid_response");
  });

  it("falla de red, timeout, estado de error y redireccion: unavailable, sin URL ni cuerpo en el mensaje", async () => {
    for (const fetchImpl of [
      vi.fn().mockRejectedValue(new TypeError("fetch failed https://fuente-bcra.example.test")),
      vi.fn().mockRejectedValue(new DOMException("timeout", "TimeoutError")),
      respond("SECRETO-DEL-CUERPO", { status: 503 }),
      respond("SECRETO-DEL-CUERPO", { status: 404 }),
      respond("x", { status: 429 }),
    ]) {
      const error = await failure(
        new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: fetchImpl as never }).fetch(
          "icl",
          range,
        ),
      );
      expect(error.code).toBe("unavailable");
      expect(error.message).not.toContain("fuente-bcra");
      expect(error.message).not.toContain("SECRETO");
    }
  });

  it("respuesta demasiado grande (declarada o real): unavailable", async () => {
    const declared = respond("{}", { headers: { "content-length": "999999" } });
    expect(
      (
        await failure(
          new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: declared, maxBytes: 100 }).fetch(
            "icl",
            range,
          ),
        )
      ).code,
    ).toBe("unavailable");
    const real = respond(" ".repeat(500));
    expect(
      (
        await failure(
          new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: real, maxBytes: 100 }).fetch(
            "icl",
            range,
          ),
        )
      ).code,
    ).toBe("unavailable");
  });

  it("cuerpo que no se entiende (HTML, xls, error de la API): invalid_response", async () => {
    for (const body of ["<html>login</html>", XLS_MAGIC, BCRA_ERROR_SAMPLE]) {
      const provider = new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: respond(body) });
      expect((await failure(provider.fetch("icl", range))).code).toBe("invalid_response");
    }
  });

  it("exige https y sin credenciales; solo atiende icl", async () => {
    for (const url of ["http://x.example.test/a", "https://u:p@x.example.test/a", "no-es-url"]) {
      expect(() => new BcraIndexProvider({ sourceUrl: url })).toThrow(IndexProviderError);
    }
    const provider = new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl: respond("{}") });
    await expect(provider.fetch("ipc", range)).rejects.toThrow(TypeError);
  });
});

describe("IndecIndexProvider", () => {
  it("pide los meses del rango y devuelve el mes de `from` aunque no sea dia 1", async () => {
    const fetchImpl = respond(INDEC_CSV_SAMPLE);
    const provider = new IndecIndexProvider({ sourceUrl: IPC_URL, fetchImpl });
    const result = await provider.fetch("ipc", { from: "2024-01-15", to: "2024-03-31" });
    expect(result.map((o) => o.valueDate)).toEqual(["2024-01-01", "2024-02-01", "2024-03-01"]);
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0]! as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.searchParams.get("ids")).toBe("148.3_INIVELNAL_DICI_M_26");
    expect(parsed.searchParams.get("format")).toBe("csv");
    expect(parsed.searchParams.get("start_date")).toBe("2024-01");
    expect(parsed.searchParams.get("end_date")).toBe("2024-03");
    expect(init.redirect).toBe("error");
  });

  it("errores: red -> unavailable; cuerpo ilegible -> invalid_response; serie equivocada -> TypeError", async () => {
    const range = { from: "2024-01-01", to: "2024-03-31" };
    const down = new IndecIndexProvider({
      sourceUrl: IPC_URL,
      fetchImpl: respond("x", { status: 500 }),
    });
    expect((await failure(down.fetch("ipc", range))).code).toBe("unavailable");
    const bad = new IndecIndexProvider({ sourceUrl: IPC_URL, fetchImpl: respond("<html></html>") });
    expect((await failure(bad.fetch("ipc", range))).code).toBe("invalid_response");
    await expect(bad.fetch("icl", range)).rejects.toThrow(TypeError);
    expect(() => new IndecIndexProvider({ sourceUrl: "http://x.example.test" })).toThrow(
      IndexProviderError,
    );
  });
});

describe("createIndexProviders", () => {
  it("solo arma los proveedores con URL", () => {
    expect(Object.keys(createIndexProviders({}))).toEqual([]);
    expect(Object.keys(createIndexProviders({ icl: ICL_URL }))).toEqual(["icl"]);
    expect(Object.keys(createIndexProviders({ icl: ICL_URL, ipc: IPC_URL })).sort()).toEqual([
      "icl",
      "ipc",
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Contrato comun: el falso y los dos reales (con `fetchImpl` simulado) se comportan igual de cara al job.
// ---------------------------------------------------------------------------------------------------------------------------
interface ContractCase {
  name: string;
  series: IndexSeries;
  /** Dos fechas con dato dentro de `range` y una fuera. */
  range: { from: string; to: string };
  make(mode: "ok" | "down" | "garbage"): IndexProvider;
}

const FAKE_ICL_DATES = ["2024-03-01", "2024-03-02", "2024-03-04"];
const contractCases: ContractCase[] = [
  {
    name: "FakeIndexProvider (icl)",
    series: "icl",
    range: { from: "2024-03-01", to: "2024-03-03" },
    make(mode) {
      const fake = new FakeIndexProvider();
      for (const [i, d] of FAKE_ICL_DATES.entries()) fake.set("icl", d, 8_000_000n + BigInt(i));
      if (mode === "down") fake.failWith = "unavailable";
      if (mode === "garbage") fake.failWith = "invalid_response";
      return fake;
    },
  },
  {
    name: "FakeIndexProvider (ipc)",
    series: "ipc",
    range: { from: "2024-01-01", to: "2024-02-01" },
    make(mode) {
      const fake = new FakeIndexProvider();
      for (const [i, d] of ["2024-01-01", "2024-02-01", "2024-03-01"].entries()) {
        fake.set("ipc", d, 4_000_000_000n + BigInt(i));
      }
      if (mode === "down") fake.failWith = "unavailable";
      if (mode === "garbage") fake.failWith = "invalid_response";
      return fake;
    },
  },
  {
    name: "BcraIndexProvider",
    series: "icl",
    range: { from: "2024-03-01", to: "2024-03-03" },
    make(mode) {
      const fetchImpl =
        mode === "down"
          ? (vi.fn().mockRejectedValue(new TypeError("down")) as never)
          : respond(mode === "garbage" ? "<html></html>" : BCRA_V3_SAMPLE);
      return new BcraIndexProvider({ sourceUrl: ICL_URL, fetchImpl });
    },
  },
  {
    name: "IndecIndexProvider",
    series: "ipc",
    range: { from: "2024-01-01", to: "2024-02-01" },
    make(mode) {
      const fetchImpl =
        mode === "down"
          ? (vi.fn().mockRejectedValue(new TypeError("down")) as never)
          : respond(mode === "garbage" ? "<html></html>" : INDEC_CSV_SAMPLE);
      return new IndecIndexProvider({ sourceUrl: IPC_URL, fetchImpl });
    },
  },
];

describe.each(contractCases)("contrato de IndexProvider: $name", (c) => {
  it("devuelve solo lo del rango, ordenado, y cada observacion cumple IndexObservationSchema", async () => {
    const result = await c.make("ok").fetch(c.series, c.range);
    expect(result.length).toBeGreaterThan(0);
    const dates = result.map((o) => o.valueDate);
    expect(dates).toEqual([...dates].sort());
    expect(new Set(dates).size).toBe(dates.length);
    for (const o of result) {
      expect(o.series).toBe(c.series);
      expect(o.valueDate >= c.range.from && o.valueDate <= c.range.to).toBe(true);
      expect(IndexObservationSchema.safeParse(o).success).toBe(true);
    }
  });

  it("una caida es IndexProviderError `unavailable`; un cuerpo ilegible, `invalid_response` (nunca un valor inventado)", async () => {
    expect((await failure(c.make("down").fetch(c.series, c.range))).code).toBe("unavailable");
    const garbage = await failure(c.make("garbage").fetch(c.series, c.range));
    expect(garbage.code).toBe("invalid_response");
  });
});

describe("FakeIndexProvider", () => {
  it("registra las llamadas, falla por serie y puede devolver un valor invalido a pedido", async () => {
    const fake = new FakeIndexProvider().set("icl", "2024-03-01", 8_000_000n);
    fake.failSeries.set("ipc", "unavailable");
    expect(await fake.fetch("icl", { from: "2024-03-01", to: "2024-03-01" })).toHaveLength(1);
    expect((await failure(fake.fetch("ipc", { from: "2024-03-01", to: "2024-03-01" }))).code).toBe(
      "unavailable",
    );
    expect(fake.calls).toHaveLength(2);
    fake.returnInvalidValue = true;
    const [bad] = await fake.fetch("icl", { from: "2024-03-01", to: "2024-03-01" });
    expect(IndexObservationSchema.safeParse(bad).success).toBe(false);
    fake.remove("icl", "2024-03-01");
    expect(await fake.fetch("icl", { from: "2024-03-01", to: "2024-03-01" })).toEqual([]);
  });
});
