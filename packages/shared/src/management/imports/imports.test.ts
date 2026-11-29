import { describe, expect, it } from "vitest";
import {
  IMPORT_FAILURE_CODES,
  IMPORT_FAILURE_MESSAGES,
  IMPORT_ROW_ERROR_CODES,
  IMPORT_ROW_ERROR_MESSAGES,
  IMPORT_SHEETS,
  IMPORT_SHEET_DEPENDENCIES,
  IMPORT_SHEET_SPECS,
  IMPORT_TEMPLATE,
  IMPORT_WARNING_CODES,
  IMPORT_WARNING_MESSAGES,
  IMPORT_ROW_DATA_SCHEMAS,
  ImportConfirmSchema,
  ImportJobDtoSchema,
  ImportPreviewDtoSchema,
  ImportRowDtoSchema,
  ImportRowListQuerySchema,
  ImportTemplateQuerySchema,
  ManagementImportPayloadSchema,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  cbuCheckDigits,
  computeOpeningBalances,
  detectImportFormat,
  emptyImportSummary,
  importColumnHeader,
  importExampleRow,
  importListLabels,
  importRowErrorMessage,
  isBlankImportRow,
  isImportFileSizeValid,
  matchImportHeaders,
  normalizeImportKey,
  parseImportAmount,
  parseImportDate,
  parseImportInteger,
  parseImportPercentBp,
  parseImportPeriod,
  renderImportTemplateCsv,
  resolveImportListValue,
  resolveImportSheet,
  validateImportRow,
  type ImportSheet,
} from "../../index.js";

const NOW = "2026-11-29T12:00:00.000Z";
const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

/** CBU de prueba (banco 999, no existe) con sus dos dígitos verificadores. */
const CBU_DATA = "99900010000012345678";
const CBU_CHECK = cbuCheckDigits(CBU_DATA);
const VALID_CBU = `${CBU_DATA.slice(0, 7)}${CBU_CHECK.branch}${CBU_DATA.slice(7)}${CBU_CHECK.account}`;

function errorsOf(sheet: ImportSheet, row: Record<string, unknown>) {
  const result = validateImportRow(sheet, row);
  if (result.ok) throw new Error("se esperaba una fila inválida");
  return result.errors;
}

const person = {
  name: "Ana García",
  kind: "fisica",
  roles: "propietario",
  documentType: "dni",
  documentNumber: "20.123.456",
};

const contract = {
  ref: "CTR-001",
  propertyRef: "INM-001",
  lesseeDocumentType: "dni",
  lesseeDocumentNumber: "30123456",
  regime: "dnu_70_2023",
  startDate: "2026-03-01",
  endDate: "2028-02-29",
  currency: "ARS",
  baseRentAmount: "500000",
  indexType: "ipc",
  adjustEveryMonths: "3",
  dueDay: "10",
};

describe("celdas de la planilla (L20-05, L20-18)", () => {
  it("importes: pesos con hasta dos decimales, pasados a centavos", () => {
    expect(parseImportAmount("1500")).toBe(150_000);
    expect(parseImportAmount("1500,50")).toBe(150_050);
    expect(parseImportAmount("1500.5")).toBe(150_050);
    expect(parseImportAmount("$ 1500")).toBe(150_000);
    expect(parseImportAmount("0")).toBe(0);
    expect(parseImportAmount(1500.5)).toBe(150_050);
    expect(parseImportAmount("007")).toBe(700);
  });

  it("importes: rechaza lo ambiguo, los signos y las fórmulas", () => {
    for (const bad of [
      "1.500", // ¿mil quinientos o uno con cinco?
      "1.500,50", // separador de miles
      "-500",
      "+500",
      "=1+1",
      "@SUM(A1)",
      "1500,505",
      "abc",
      "",
      "1e3",
      "99999999999999999",
    ]) {
      expect(parseImportAmount(bad), bad).toBeNull();
    }
    expect(parseImportAmount(0.1 + 0.2)).toBeNull();
    expect(parseImportAmount(1e21)).toBeNull();
    expect(parseImportAmount(undefined)).toBeNull();
  });

  it("porcentajes: a basis points, de 0 a 100, sin el signo %", () => {
    expect(parseImportPercentBp("50")).toBe(5000);
    expect(parseImportPercentBp("33,33")).toBe(3333);
    expect(parseImportPercentBp("0,1")).toBe(10);
    expect(parseImportPercentBp("100")).toBe(10_000);
    expect(parseImportPercentBp("100,01")).toBeNull();
    expect(parseImportPercentBp("50%")).toBeNull();
    expect(parseImportPercentBp("-5")).toBeNull();
    expect(parseImportPercentBp("1.500")).toBeNull();
  });

  it("enteros, fechas y períodos", () => {
    expect(parseImportInteger("10")).toBe(10);
    expect(parseImportInteger("-1")).toBeNull();
    expect(parseImportInteger("1,5")).toBeNull();
    expect(parseImportDate("2026-03-01")).toBe("2026-03-01");
    expect(parseImportDate("1/3/2026")).toBe("2026-03-01");
    expect(parseImportDate("01-03-2026")).toBe("2026-03-01");
    expect(parseImportDate("31/02/2026")).toBeNull();
    expect(parseImportDate("2026-13-01")).toBeNull();
    expect(parseImportDate(46082)).toBeNull(); // serial de planilla: no se adivina
    expect(parseImportDate("=HYPERLINK()")).toBeNull();
    expect(parseImportPeriod("2026-10")).toBe("2026-10-01");
    expect(parseImportPeriod("10/2026")).toBe("2026-10-01");
    expect(parseImportPeriod("2026-10-01")).toBe("2026-10-01");
    expect(parseImportPeriod("2026-10-15")).toBeNull();
    expect(parseImportPeriod("2026-13")).toBeNull();
  });

  it("listas: palabras en español sin acentos ni mayúsculas, o el código del enum", () => {
    expect(resolveImportListValue("personKind", "Física")).toBe("natural");
    expect(resolveImportListValue("personKind", "natural")).toBe("natural");
    expect(resolveImportListValue("regime", "Ley 27551")).toBe("law27551");
    expect(resolveImportListValue("regime", "DNU 70/2023")).toBe("dnu70_2023");
    expect(resolveImportListValue("cashCustody", "terceros")).toBe("third_party");
    expect(resolveImportListValue("currency", "usd")).toBe("USD");
    expect(resolveImportListValue("currency", "EUR")).toBeNull();
    expect(resolveImportListValue("currency", 5)).toBeNull();
    expect(importListLabels("personKind")).toEqual(["fisica", "juridica"]);
    expect(normalizeImportKey("  Cajas y Bancos ")).toBe("cajas_y_bancos");
  });
});

describe("plantilla de importación (columnas por hoja)", () => {
  it("tiene las siete hojas, en el orden de aplicación, y cada una depende solo de las anteriores", () => {
    expect(IMPORT_SHEET_SPECS.map((s) => s.sheet)).toEqual([...IMPORT_SHEETS]);
    IMPORT_SHEETS.forEach((sheet, i) => {
      for (const dep of IMPORT_SHEET_DEPENDENCIES[sheet]) {
        expect(IMPORT_SHEETS.indexOf(dep)).toBeLessThan(i);
      }
    });
  });

  it("claves y encabezados únicos por hoja; las listas apuntan a una lista que existe", () => {
    for (const spec of IMPORT_SHEET_SPECS) {
      const keys = spec.columns.map((c) => c.key);
      const headers = spec.columns.map((c) => c.header);
      expect(new Set(keys).size, spec.sheet).toBe(keys.length);
      expect(new Set(headers).size, spec.sheet).toBe(headers.length);
      for (const column of spec.columns) {
        expect(column.description.length).toBeGreaterThan(0);
        if (column.type === "list")
          expect(importListLabels(column.list!).length).toBeGreaterThan(0);
      }
    }
  });

  it("la fila de ejemplo de cada hoja pasa su propio schema (plantilla y schemas no se separan)", () => {
    for (const sheet of IMPORT_SHEETS) {
      const result = validateImportRow(sheet, importExampleRow(sheet));
      expect(result.ok, sheet).toBe(true);
      if (result.ok) {
        // El dato normalizado se vuelve a leer con el schema estricto sin cambiar (lo que hace el worker).
        expect(IMPORT_ROW_DATA_SCHEMAS[sheet].parse(result.data)).toEqual(result.data);
      }
    }
  });

  it("toda columna obligatoria de la plantilla es obligatoria en el schema (y las opcionales no)", () => {
    for (const spec of IMPORT_SHEET_SPECS) {
      for (const column of spec.columns) {
        const row = importExampleRow(spec.sheet);
        delete row[column.key];
        const result = validateImportRow(spec.sheet, row);
        const missingRequired =
          !result.ok && result.errors.some((e) => e.field === column.key && e.code === "REQUIRED");
        // Columnas opcionales que dependen de otra de la misma fila (el ejemplo usa índice y punitorio).
        const conditional = ["adjustEveryMonths", "lateFeeDestination"].includes(column.key);
        if (column.required) expect(missingRequired, `${spec.sheet}.${column.key}`).toBe(true);
        else if (!conditional) expect(result.ok, `${spec.sheet}.${column.key}`).toBe(true);
      }
    }
  });

  it("matchImportHeaders: válida con las obligatorias, sin acentos ni mayúsculas; las opcionales pueden faltar", () => {
    const headers = IMPORT_TEMPLATE.people.columns.map((c) => c.header.toUpperCase());
    const ok = matchImportHeaders("people", headers);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.columnIndex.name).toBe(0);
    const minimal = IMPORT_TEMPLATE.people.columns.filter((c) => c.required).map((c) => c.header);
    expect(matchImportHeaders("people", minimal).ok).toBe(true);
  });

  it("matchImportHeaders: informa columnas que faltan, desconocidas y repetidas (L20-02)", () => {
    const required = IMPORT_TEMPLATE.people.columns.filter((c) => c.required).map((c) => c.header);
    const missing = matchImportHeaders(
      "people",
      required.filter((h) => h !== "nombre"),
    );
    expect(missing).toMatchObject({ ok: false, missing: ["nombre"] });
    const unknown = matchImportHeaders("people", [...required, "color_favorito"]);
    expect(unknown).toMatchObject({ ok: false, unknown: ["color_favorito"] });
    const dup = matchImportHeaders("people", [...required, "nombre"]);
    expect(dup).toMatchObject({ ok: false, duplicated: ["nombre"] });
  });

  it("resolveImportSheet: por nombre de hoja; una hoja desconocida es null (L20-02)", () => {
    expect(resolveImportSheet("Personas")).toBe("people");
    expect(resolveImportSheet("Cajas y bancos")).toBe("opening_cash");
    expect(resolveImportSheet("saldos inquilinos")).toBe("opening_lessee");
    expect(resolveImportSheet("hoja1")).toBeNull();
    expect(resolveImportSheet(3)).toBeNull();
  });

  it("importColumnHeader traduce el campo de un error al encabezado", () => {
    expect(importColumnHeader("properties", "owner2ShareBp")).toBe("propietario2_porcentaje");
    expect(importColumnHeader("people", "nombre")).toBeNull();
  });

  it("la plantilla en CSV es un solo archivo con una sección `#hoja` por hoja", () => {
    const csv = renderImportTemplateCsv();
    const sections = csv.split("\r\n").filter((l) => l.startsWith("#hoja,"));
    expect(sections).toEqual(IMPORT_SHEET_SPECS.map((s) => `#hoja,${s.title}`));
    expect(csv).toContain("nombre,tipo_persona,roles");
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

describe("fila de personas (L20-05, L20-06)", () => {
  it("válida: normaliza el documento, el rol y el tipo", () => {
    const result = validateImportRow("people", {
      ...person,
      email: " ANA@Example.com ",
      cbu: VALID_CBU,
    });
    expect(result).toMatchObject({
      ok: true,
      data: {
        kind: "natural",
        roles: ["owner"],
        documentNumber: "20123456",
        email: "ana@example.com",
        cbu: VALID_CBU,
        phone: null,
      },
    });
  });

  it("inválida: documento mal para su tipo, CBU, email, teléfono y alias, cada uno con su código y sin el valor", () => {
    const row = {
      ...person,
      documentNumber: "12",
      email: "no-es-email",
      phone: "12",
      cbu: "1234567890123456789012",
      cbuAlias: "a b",
    };
    const result = validateImportRow("people", row);
    expect(result.ok).toBe(false);
    expect(errorsOf("people", { ...row, documentNumber: "12" })).toEqual(
      expect.arrayContaining([
        { field: "email", code: "INVALID_EMAIL" },
        { field: "phone", code: "INVALID_PHONE" },
        { field: "cbu", code: "INVALID_CBU" },
        { field: "cbuAlias", code: "INVALID_CBU_ALIAS" },
      ]),
    );
    // El documento se valida contra su tipo cuando las celdas ya están bien.
    expect(errorsOf("people", { ...person, documentNumber: "12" })).toEqual([
      { field: "documentNumber", code: "INVALID_DOCUMENT" },
    ]);
    expect(
      errorsOf("people", { ...person, documentType: "cuit", documentNumber: "20123456781" }),
    ).toEqual([{ field: "documentNumber", code: "INVALID_DOCUMENT" }]);
    expect(
      JSON.stringify(errorsOf("people", { ...person, cbu: "1234567890123456789012" })),
    ).not.toContain("1234567890");
  });

  it("celdas que faltan son REQUIRED; roles repetidos o desconocidos son INVALID_ROLE", () => {
    expect(errorsOf("people", {})).toEqual(
      expect.arrayContaining([
        { field: "name", code: "REQUIRED" },
        { field: "kind", code: "REQUIRED" },
        { field: "roles", code: "REQUIRED" },
        { field: "documentType", code: "REQUIRED" },
        { field: "documentNumber", code: "REQUIRED" },
      ]),
    );
    expect(errorsOf("people", { ...person, roles: "propietario/propietario" })).toEqual([
      { field: "roles", code: "INVALID_ROLE" },
    ]);
    expect(errorsOf("people", { ...person, roles: "dueño" })).toEqual([
      { field: "roles", code: "INVALID_ROLE" },
    ]);
    expect(
      validateImportRow("people", { ...person, roles: "propietario / inquilino" }),
    ).toMatchObject({
      ok: true,
      data: { roles: ["owner", "lessee"] },
    });
  });

  it("un texto que empieza con = + - @ es texto, no una fórmula (L20-18)", () => {
    const result = validateImportRow("people", { ...person, name: "=HYPERLINK(1)", address: "-x" });
    expect(result).toMatchObject({ ok: true, data: { name: "=HYPERLINK(1)", address: "-x" } });
  });

  it("una fila que no es un objeto falla sin lanzar", () => {
    expect(validateImportRow("people", null).ok).toBe(false);
    expect(validateImportRow("people", "texto").ok).toBe(false);
  });
});

describe("fila de inmuebles y propietarios (L20-08)", () => {
  const property = {
    ref: "INM-001",
    address: "Mitre 123, 3B",
    propertyType: "departamento",
    owner1DocumentType: "dni",
    owner1DocumentNumber: "20123456",
    owner1ShareBp: "100",
  };

  it("válida con un propietario y con dos que suman 100", () => {
    expect(validateImportRow("properties", property)).toMatchObject({
      ok: true,
      data: { owners: [{ documentType: "dni", documentNumber: "20123456", shareBp: 10_000 }] },
    });
    const two = validateImportRow("properties", {
      ...property,
      owner1ShareBp: "33,33",
      owner2DocumentType: "cuit",
      owner2DocumentNumber: "20-12345678-6",
      owner2ShareBp: "66,67",
    });
    expect(two).toMatchObject({ ok: true });
    if (two.ok) expect(two.data.owners.map((o) => o.shareBp)).toEqual([3333, 6667]);
  });

  it("los porcentajes que no suman 100 son OWNER_SHARES_INVALID, en la columna del primer porcentaje", () => {
    expect(
      errorsOf("properties", {
        ...property,
        owner1ShareBp: "60",
        owner2DocumentType: "dni",
        owner2DocumentNumber: "30123456",
        owner2ShareBp: "30",
      }),
    ).toEqual([{ field: "owner1ShareBp", code: "OWNER_SHARES_INVALID" }]);
  });

  it("el mismo propietario dos veces es DUPLICATE_OWNER", () => {
    expect(
      errorsOf("properties", {
        ...property,
        owner1ShareBp: "50",
        owner2DocumentType: "dni",
        owner2DocumentNumber: "20.123.456",
        owner2ShareBp: "50",
      }),
    ).toEqual([{ field: "owner1DocumentNumber", code: "DUPLICATE_OWNER" }]);
  });

  it("un propietario a medias marca las celdas que faltan; sin ninguno falta el primero", () => {
    expect(errorsOf("properties", { ...property, owner2DocumentType: "dni" })).toEqual(
      expect.arrayContaining([
        { field: "owner2DocumentNumber", code: "REQUIRED" },
        { field: "owner2ShareBp", code: "REQUIRED" },
      ]),
    );
    expect(
      errorsOf("properties", {
        ref: "A",
        address: "Mitre 123",
        propertyType: "casa",
      }),
    ).toEqual(
      expect.arrayContaining([
        { field: "owner1DocumentType", code: "REQUIRED" },
        { field: "owner1ShareBp", code: "REQUIRED" },
      ]),
    );
  });

  it("código con caracteres no permitidos y dirección muy corta", () => {
    expect(errorsOf("properties", { ...property, ref: "INM 001" })).toEqual([
      { field: "ref", code: "INVALID_TEXT" },
    ]);
    expect(errorsOf("properties", { ...property, address: "ab" })).toEqual([
      { field: "address", code: "INVALID_VALUE" },
    ]);
  });

  it("documento de propietario inválido para su tipo", () => {
    expect(errorsOf("properties", { ...property, owner1DocumentNumber: "1" })).toEqual([
      { field: "owner1DocumentNumber", code: "INVALID_DOCUMENT" },
    ]);
  });
});

describe("fila de contratos (L20-05, L20-13)", () => {
  it("válida: aplica los valores por defecto y normaliza importes y porcentajes", () => {
    expect(validateImportRow("contracts", contract)).toMatchObject({
      ok: true,
      data: {
        baseRentAmount: 50_000_000,
        adjustEveryMonths: 3,
        lateFeeDailyBp: 0,
        lateFeeDestination: null,
        adminFeeBp: 0,
        adminFeeBase: "rent",
        depositAmount: 0,
        lastAdjustmentOn: null,
        firstInstallmentPeriod: null,
        lesseeDocumentNumber: "30123456",
      },
    });
    expect(
      validateImportRow("contracts", {
        ...contract,
        lateFeeDailyBp: "0,1",
        lateFeeDestination: "inmobiliaria",
        adminFeeBp: "6",
        adminFeeBase: "cobrado_propietario",
        depositAmount: "500000",
        lastAdjustmentOn: "01/06/2026",
        firstInstallmentPeriod: "2026-12",
      }),
    ).toMatchObject({
      ok: true,
      data: {
        lateFeeDailyBp: 10,
        lateFeeDestination: "agency",
        adminFeeBp: 600,
        adminFeeBase: "owner_collected",
        depositAmount: 50_000_000,
        lastAdjustmentOn: "2026-06-01",
        firstInstallmentPeriod: "2026-12-01",
      },
    });
  });

  it("celdas inválidas: fecha, importe, moneda, régimen, índice y día", () => {
    expect(
      errorsOf("contracts", {
        ...contract,
        startDate: "31/02/2026",
        baseRentAmount: "1.500",
        currency: "EUR",
        regime: "ley_1",
        indexType: "dolar",
        dueDay: "x",
      }),
    ).toEqual(
      expect.arrayContaining([
        { field: "startDate", code: "INVALID_DATE" },
        { field: "baseRentAmount", code: "INVALID_AMOUNT" },
        { field: "currency", code: "INVALID_CURRENCY" },
        { field: "regime", code: "INVALID_REGIME" },
        { field: "indexType", code: "INVALID_INDEX" },
        { field: "dueDay", code: "INVALID_NUMBER" },
      ]),
    );
  });

  it("un importe que empieza con = + - @ no se interpreta como fórmula: es INVALID_AMOUNT (L20-18)", () => {
    for (const bad of ["=500000", "+500000", "-500000", "@500000"]) {
      expect(errorsOf("contracts", { ...contract, baseRentAmount: bad })).toEqual([
        { field: "baseRentAmount", code: "INVALID_AMOUNT" },
      ]);
    }
  });

  it("fin no posterior al inicio y plazo mayor a 120 meses: DATE_RANGE_INVALID", () => {
    expect(errorsOf("contracts", { ...contract, endDate: "2026-03-01" })).toEqual([
      { field: "endDate", code: "DATE_RANGE_INVALID" },
    ]);
    expect(errorsOf("contracts", { ...contract, endDate: "2037-03-02" })).toEqual([
      { field: "endDate", code: "DATE_RANGE_INVALID" },
    ]);
  });

  it("régimen que no admite el índice o la periodicidad: LEASE_REGIME_MISMATCH", () => {
    expect(errorsOf("contracts", { ...contract, regime: "ley_27551" })).toEqual([
      { field: "indexType", code: "LEASE_REGIME_MISMATCH" },
    ]);
    expect(
      errorsOf("contracts", {
        ...contract,
        regime: "ley_27551",
        indexType: "icl",
        adjustEveryMonths: "6",
      }),
    ).toEqual([{ field: "adjustEveryMonths", code: "LEASE_REGIME_MISMATCH" }]);
    expect(
      validateImportRow("contracts", {
        ...contract,
        regime: "ley_27551",
        indexType: "icl",
        adjustEveryMonths: "12",
      }).ok,
    ).toBe(true);
  });

  it("periodicidad según el índice: ADJUST_PERIODICITY_INVALID", () => {
    expect(errorsOf("contracts", { ...contract, adjustEveryMonths: "" })).toEqual([
      { field: "adjustEveryMonths", code: "ADJUST_PERIODICITY_INVALID" },
    ]);
    expect(errorsOf("contracts", { ...contract, indexType: "ninguno" })).toEqual([
      { field: "adjustEveryMonths", code: "ADJUST_PERIODICITY_INVALID" },
    ]);
    expect(
      validateImportRow("contracts", { ...contract, indexType: "ninguno", adjustEveryMonths: "" })
        .ok,
    ).toBe(true);
    expect(
      errorsOf("contracts", {
        ...contract,
        indexType: "ninguno",
        adjustEveryMonths: "",
        lastAdjustmentOn: "2026-06-01",
      }),
    ).toEqual([{ field: "lastAdjustmentOn", code: "ADJUST_PERIODICITY_INVALID" }]);
  });

  it("con punitorio hace falta el destino; el último ajuste y el primer período tienen que caer dentro del contrato", () => {
    expect(errorsOf("contracts", { ...contract, lateFeeDailyBp: "0,1" })).toEqual([
      { field: "lateFeeDestination", code: "REQUIRED" },
    ]);
    expect(errorsOf("contracts", { ...contract, lastAdjustmentOn: "2025-01-01" })).toEqual([
      { field: "lastAdjustmentOn", code: "DATE_RANGE_INVALID" },
    ]);
    expect(errorsOf("contracts", { ...contract, firstInstallmentPeriod: "2026-02" })).toEqual([
      { field: "firstInstallmentPeriod", code: "DATE_RANGE_INVALID" },
    ]);
    expect(errorsOf("contracts", { ...contract, dueDay: "29" })).toEqual([
      { field: "dueDay", code: "INVALID_VALUE" },
    ]);
  });

  it("documento del inquilino inválido para su tipo", () => {
    expect(errorsOf("contracts", { ...contract, lesseeDocumentNumber: "1" })).toEqual([
      { field: "lesseeDocumentNumber", code: "INVALID_DOCUMENT" },
    ]);
  });
});

describe("filas de saldos iniciales (L20-14)", () => {
  it("saldo de inquilino: cuota adeudada con su período, vencimiento y monto positivo", () => {
    const row = {
      contractRef: "CTR-001",
      periodMonth: "2026-10",
      dueDate: "10/10/2026",
      amount: "500000",
    };
    expect(validateImportRow("opening_lessee", row)).toMatchObject({
      ok: true,
      data: { periodMonth: "2026-10-01", dueDate: "2026-10-10", amount: 50_000_000 },
    });
    expect(errorsOf("opening_lessee", { ...row, amount: "0" })).toEqual([
      { field: "amount", code: "INVALID_AMOUNT" },
    ]);
    expect(errorsOf("opening_lessee", { ...row, periodMonth: "2026-10-15" })).toEqual([
      { field: "periodMonth", code: "INVALID_PERIOD" },
    ]);
    expect(errorsOf("opening_lessee", { ...row, dueDate: "mañana" })).toEqual([
      { field: "dueDate", code: "INVALID_DATE" },
    ]);
  });

  it("saldo de propietario: documento válido, moneda y monto positivo", () => {
    const row = {
      ownerDocumentType: "dni",
      ownerDocumentNumber: "20123456",
      currency: "usd",
      amount: "250,5",
    };
    expect(validateImportRow("opening_owner", row)).toMatchObject({
      ok: true,
      data: { currency: "USD", amount: 25_050 },
    });
    expect(errorsOf("opening_owner", { ...row, currency: "BRL" })).toEqual([
      { field: "currency", code: "INVALID_CURRENCY" },
    ]);
    expect(errorsOf("opening_owner", { ...row, ownerDocumentNumber: "1" })).toEqual([
      { field: "ownerDocumentNumber", code: "INVALID_DOCUMENT" },
    ]);
    expect(errorsOf("opening_owner", { ...row, amount: "-1" })).toEqual([
      { field: "amount", code: "INVALID_AMOUNT" },
    ]);
  });

  it("depósito: contrato y monto positivo", () => {
    expect(
      validateImportRow("opening_deposit", { contractRef: "CTR-001", amount: "500000" }).ok,
    ).toBe(true);
    expect(errorsOf("opening_deposit", { contractRef: "CTR-001", amount: "" })).toEqual([
      { field: "amount", code: "REQUIRED" },
    ]);
  });

  it("caja y banco: el saldo puede ser cero; solo los últimos 4 dígitos de la cuenta", () => {
    const row = {
      name: "Banco terceros",
      kind: "banco",
      custody: "terceros",
      currency: "ARS",
      amount: "0",
      accountLast4: "1234",
    };
    expect(validateImportRow("opening_cash", row)).toMatchObject({
      ok: true,
      data: {
        kind: "bank",
        custody: "third_party",
        amount: 0,
        accountLast4: "1234",
        bankName: null,
      },
    });
    expect(errorsOf("opening_cash", { ...row, accountLast4: "170099220000067797370" })).toEqual([
      { field: "accountLast4", code: "INVALID_VALUE" },
    ]);
    expect(errorsOf("opening_cash", { ...row, custody: "ajena" })).toEqual([
      { field: "custody", code: "INVALID_VALUE" },
    ]);
  });
});

describe("filas vacías y códigos de error", () => {
  it("una fila sin ninguna celda con valor está vacía", () => {
    expect(isBlankImportRow({ a: "", b: "  ", c: null, d: undefined })).toBe(true);
    expect(isBlankImportRow({ a: "", b: "x" })).toBe(false);
  });

  it("cada código de error de fila y de falla tiene su texto en español, sin valores", () => {
    for (const code of IMPORT_ROW_ERROR_CODES) {
      expect(IMPORT_ROW_ERROR_MESSAGES[code].length, code).toBeGreaterThan(5);
      expect(importRowErrorMessage(code)).toBe(IMPORT_ROW_ERROR_MESSAGES[code]);
    }
    for (const code of IMPORT_FAILURE_CODES)
      expect(IMPORT_FAILURE_MESSAGES[code].length).toBeGreaterThan(5);
    for (const code of IMPORT_WARNING_CODES)
      expect(IMPORT_WARNING_MESSAGES[code].length).toBeGreaterThan(5);
    expect(Object.keys(IMPORT_ROW_ERROR_MESSAGES)).toHaveLength(IMPORT_ROW_ERROR_CODES.length);
  });

  it("los códigos que nombra el diseño existen (L20-06, L20-07)", () => {
    for (const code of ["DUPLICATE_IN_FILE", "ALREADY_EXISTS", "REFERENCE_NOT_FOUND"]) {
      expect(IMPORT_ROW_ERROR_CODES).toContain(code);
    }
  });
});

describe("saldos de apertura por moneda (L20-14)", () => {
  it("una transacción por moneda; la diferencia va a 3.1 y las cuotas adeudadas no la mueven", () => {
    const result = computeOpeningBalances({
      installments: [
        { currency: "ARS", amount: 50_000_000 },
        { currency: "ARS", amount: 50_000_000 },
      ],
      ownerBalances: [{ currency: "ARS", amount: 25_000_000 }],
      deposits: [{ currency: "ARS", amount: 50_000_000 }],
      cashAccounts: [
        { currency: "ARS", custody: "third_party", amount: 100_000_000 },
        { currency: "ARS", custody: "own", amount: 10_000_000 },
      ],
    });
    expect(result).toEqual([
      {
        currency: "ARS",
        thirdPartyCash: 100_000_000,
        ownCash: 10_000_000,
        lesseeReceivable: 100_000_000,
        ownerPayable: 25_000_000,
        deposits: 50_000_000,
        equity: 35_000_000, // 110.000.000 − 25.000.000 − 50.000.000
        coverageSurplus: 25_000_000, // 100.000.000 − (25.000.000 + 50.000.000)
        warnings: [],
      },
    ]);
  });

  it("solo las monedas con filas, en el orden de la gestión; una moneda no mezcla con la otra", () => {
    const result = computeOpeningBalances({
      installments: [],
      ownerBalances: [{ currency: "USD", amount: 100 }],
      deposits: [],
      cashAccounts: [{ currency: "ARS", custody: "own", amount: 5 }],
    });
    expect(result.map((r) => r.currency)).toEqual(["ARS", "USD"]);
    expect(result[1]).toMatchObject({ ownerPayable: 100, equity: -100 });
  });

  it("avisa si las cajas de terceros no cubren lo que se debe (INV-07) y si el patrimonio queda negativo", () => {
    const [short] = computeOpeningBalances({
      installments: [],
      ownerBalances: [{ currency: "ARS", amount: 100 }],
      deposits: [],
      cashAccounts: [
        { currency: "ARS", custody: "third_party", amount: 60 },
        { currency: "ARS", custody: "own", amount: 100 },
      ],
    });
    expect(short).toMatchObject({
      coverageSurplus: -40,
      equity: 60,
      warnings: ["OPENING_COVERAGE_DEFICIT"],
    });
    const [negative] = computeOpeningBalances({
      installments: [],
      ownerBalances: [{ currency: "ARS", amount: 100 }],
      deposits: [],
      cashAccounts: [{ currency: "ARS", custody: "third_party", amount: 60 }],
    });
    expect(negative!.warnings).toEqual(["OPENING_COVERAGE_DEFICIT", "OPENING_EQUITY_NEGATIVE"]);
  });

  it("sin filas no hay nada; un importe inválido lanza", () => {
    expect(
      computeOpeningBalances({
        installments: [],
        ownerBalances: [],
        deposits: [],
        cashAccounts: [],
      }),
    ).toEqual([]);
    expect(() =>
      computeOpeningBalances({
        installments: [{ currency: "ARS", amount: 1.5 }],
        ownerBalances: [],
        deposits: [],
        cashAccounts: [],
      }),
    ).toThrow(RangeError);
  });
});

describe("archivo (L20-01, L20-02, SEC-31)", () => {
  it("detecta el formato por los primeros bytes, no por la extensión", () => {
    expect(detectImportFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toBe("xlsx");
    expect(detectImportFormat(new TextEncoder().encode("#hoja,personas\r\nnombre\r\n"))).toBe(
      "csv",
    );
    expect(
      detectImportFormat(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0x01])),
    ).toBeNull(); // PDF
    expect(detectImportFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBeNull(); // JPEG
    expect(detectImportFormat(new Uint8Array([]))).toBeNull();
  });

  it("el tope es de 5 MB y no admite archivos vacíos", () => {
    expect(MAX_IMPORT_BYTES).toBe(5_242_880);
    expect(MAX_IMPORT_ROWS).toBe(5000);
    expect(isImportFileSizeValid(MAX_IMPORT_BYTES)).toBe(true);
    expect(isImportFileSizeValid(MAX_IMPORT_BYTES + 1)).toBe(false);
    expect(isImportFileSizeValid(0)).toBe(false);
    expect(isImportFileSizeValid(1.5)).toBe(false);
  });
});

describe("entradas y DTOs (L20-09 a L20-12)", () => {
  const job = {
    id: U1,
    status: "validated",
    fileFormat: "xlsx",
    sizeBytes: 20_000,
    rowsTotal: 3,
    rowsError: 1,
    skipInvalidRows: false,
    summary: emptyImportSummary(),
    failureCode: null,
    expiresAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const row = {
    id: U2,
    sheet: "people",
    rowNo: 2,
    status: "error",
    errors: [{ field: "cbu", code: "INVALID_CBU", message: IMPORT_ROW_ERROR_MESSAGES.INVALID_CBU }],
    createdEntityType: null,
    createdEntityId: null,
  };

  it("confirmar: por defecto no omite filas; solo acepta un booleano", () => {
    expect(ImportConfirmSchema.parse({})).toEqual({ skipInvalidRows: false });
    expect(ImportConfirmSchema.parse({ skipInvalidRows: true })).toEqual({ skipInvalidRows: true });
    expect(ImportConfirmSchema.safeParse({ skipInvalidRows: "si" }).success).toBe(false);
  });

  it("consultas: la plantilla por defecto es xlsx; las filas se filtran por estado y hoja", () => {
    expect(ImportTemplateQuerySchema.parse({}).format).toBe("xlsx");
    expect(ImportTemplateQuerySchema.parse({ format: "csv" }).format).toBe("csv");
    expect(ImportTemplateQuerySchema.safeParse({ format: "pdf" }).success).toBe(false);
    expect(
      ImportRowListQuerySchema.parse({ status: "error", sheet: "contracts", page: "2" }),
    ).toMatchObject({
      status: "error",
      sheet: "contracts",
      page: 2,
    });
    expect(ImportRowListQuerySchema.safeParse({ status: "pendiente" }).success).toBe(false);
  });

  it("el payload del outbox lleva solo el id del trabajo (SEC-30)", () => {
    expect(ManagementImportPayloadSchema.parse({ importJobId: U1 })).toEqual({ importJobId: U1 });
    expect(ManagementImportPayloadSchema.safeParse({ importJobId: U1, name: "Ana" }).success).toBe(
      false,
    );
    expect(ManagementImportPayloadSchema.safeParse({ importJobId: "x" }).success).toBe(false);
    expect(ManagementImportPayloadSchema.safeParse({}).success).toBe(false);
  });

  it("ImportJobDto: válido; sin datos de más", () => {
    expect(ImportJobDtoSchema.parse(job)).toMatchObject({ id: U1, status: "validated" });
    expect(ImportJobDtoSchema.safeParse({ ...job, status: "pending" }).success).toBe(false);
    expect(ImportJobDtoSchema.safeParse({ ...job, rowsTotal: MAX_IMPORT_ROWS + 1 }).success).toBe(
      false,
    );
    expect(ImportJobDtoSchema.parse({ ...job, fileSha256: "abc" })).not.toHaveProperty(
      "fileSha256",
    );
  });

  it("ImportRowDto: lista blanca estricta; nunca lleva el dato de la fila", () => {
    expect(ImportRowDtoSchema.parse(row)).toMatchObject({ rowNo: 2, sheet: "people" });
    expect(ImportRowDtoSchema.safeParse({ ...row, data: { name: "Ana" } }).success).toBe(false);
    expect(ImportRowDtoSchema.safeParse({ ...row, rowNo: 0 }).success).toBe(false);
    expect(
      ImportRowDtoSchema.safeParse({
        ...row,
        errors: [{ field: "cbu", code: "OTRO", message: "x" }],
      }).success,
    ).toBe(false);
  });

  it("ImportPreviewDto: hasta 20 filas con error y los saldos de apertura por moneda", () => {
    const opening = computeOpeningBalances({
      installments: [],
      ownerBalances: [],
      deposits: [],
      cashAccounts: [{ currency: "ARS", custody: "own", amount: 100 }],
    });
    expect(ImportPreviewDtoSchema.parse({ job, errorSample: [row], opening })).toMatchObject({
      opening: [{ currency: "ARS", ownCash: 100 }],
    });
    expect(
      ImportPreviewDtoSchema.safeParse({
        job,
        errorSample: Array.from({ length: 21 }, () => row),
        opening,
      }).success,
    ).toBe(false);
  });
});
