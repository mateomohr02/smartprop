import type { ImportSheet } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { buildCsv, exampleRows, type SheetRows } from "../../../test-utils/import-fixtures.js";
import { parseImportFile } from "./management-imports.parse.js";
import { computeImportOpening, summarizeRows } from "./management-imports.preview.js";
import {
  cashNameKey,
  collectCashNames,
  collectPersonKeys,
  crossValidateRows,
  personKey,
  propertyTypeKey,
  validateRowsLocal,
  type ExistingLookups,
  type ValidatedRow,
} from "./management-imports.validate.js";

/**
 * Validacion de las filas de la importacion (GM6-03; L20-05 a L20-08, L20-18). Puras: el archivo se arma como CSV, se lee y se valida
 * contra un catalogo y unas personas «existentes» que la prueba define.
 */

const NONE: ExistingLookups = {
  today: "2026-11-11",
  people: new Map(),
  propertyTypes: new Set([propertyTypeKey("departamento"), propertyTypeKey("casa")]),
  cashNames: new Set(),
};

function run(rows: SheetRows, existing: Partial<ExistingLookups> = {}): ValidatedRow[] {
  const parsed = parseImportFile(buildCsv(rows));
  const local = validateRowsLocal(parsed.sheets);
  return crossValidateRows(local, { ...NONE, ...existing });
}

const of = (rows: ValidatedRow[], sheet: ImportSheet): ValidatedRow[] =>
  rows.filter((r) => r.sheet === sheet);
const codes = (row: ValidatedRow | undefined): string[] =>
  (row?.errors ?? []).map((e) => `${e.field}:${e.code}`);

describe("un archivo completo y valido (las filas de ejemplo de la plantilla)", () => {
  it("todas las filas pasan y guardan su dato normalizado", () => {
    const rows = run(exampleRows());
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.status === "valid" && r.errors.length === 0)).toBe(true);
    expect(rows.every((r) => r.data !== null)).toBe(true);
    expect(of(rows, "contracts")[0]!.data).toMatchObject({
      ref: "CTR-001",
      baseRentAmount: 50_000_000,
      lateFeeDailyBp: 10,
      adminFeeBp: 600,
    });
  });

  it("resume por hoja y calcula los asientos de apertura por moneda", () => {
    const rows = run(exampleRows());
    const summary = summarizeRows(rows);
    expect(summary.sheets.people).toEqual({ total: 1, valid: 1, error: 0, skipped: 0, applied: 0 });
    expect(summary.sheets.opening_cash.total).toBe(1);
    const opening = computeImportOpening(rows);
    expect(opening).toHaveLength(1);
    expect(opening[0]).toMatchObject({
      currency: "ARS",
      thirdPartyCash: 75_000_000,
      ownerPayable: 25_000_000,
      deposits: 50_000_000,
      lesseeReceivable: 50_000_000,
      equity: 0,
      warnings: [],
    });
  });

  it("junta las claves de personas y los nombres de caja que hay que buscar en la base", () => {
    const local = validateRowsLocal(parseImportFile(buildCsv(exampleRows())).sheets);
    expect([...collectPersonKeys(local)]).toEqual([personKey("dni", "20123456")]);
    expect(collectCashNames(local)).toEqual([cashNameKey("Banco terceros")]);
  });
});

describe("L20-05 · campos invalidos: codigo por campo, sin el valor", () => {
  it("cada celda mala da su codigo y la fila queda `error` sin dato", () => {
    const base = exampleRows();
    base.people[0] = {
      ...base.people[0]!,
      email: "no-es-un-email",
      cbu: "123",
      documentNumber: "abc",
      roles: "dios",
      kind: "marciana",
    };
    const rows = run({ people: base.people });
    expect(rows[0]!.status).toBe("error");
    expect(rows[0]!.data).toBeNull();
    expect(codes(rows[0])).toEqual(
      expect.arrayContaining([
        "kind:INVALID_VALUE",
        "roles:INVALID_ROLE",
        "email:INVALID_EMAIL",
        "cbu:INVALID_CBU",
      ]),
    );
    // Las reglas entre campos (documento valido para su tipo) se informan cuando las celdas estan bien.
    const doc = exampleRows();
    doc.people[0] = { ...doc.people[0]!, documentNumber: "abc" };
    expect(codes(run({ people: doc.people })[0])).toEqual(["documentNumber:INVALID_DOCUMENT"]);
  });

  it("fecha, monto, moneda, regimen e indice invalidos", () => {
    const base = exampleRows();
    base.contracts[0] = {
      ...base.contracts[0]!,
      startDate: "31/02/2026",
      baseRentAmount: "1.500",
      currency: "EUR",
      regime: "ley_inventada",
      indexType: "dolar",
    };
    const rows = run({
      people: base.people,
      properties: base.properties,
      contracts: base.contracts,
    });
    expect(codes(of(rows, "contracts")[0])).toEqual(
      expect.arrayContaining([
        "startDate:INVALID_DATE",
        "baseRentAmount:INVALID_AMOUNT",
        "currency:INVALID_CURRENCY",
        "regime:INVALID_REGIME",
        "indexType:INVALID_INDEX",
      ]),
    );
  });

  it("L20-18 · una celda con `=`, `+`, `-` o `@` inicial es texto: en un campo numerico o de fecha se rechaza", () => {
    const base = exampleRows();
    base.contracts[0] = {
      ...base.contracts[0]!,
      baseRentAmount: "=1+1",
      depositAmount: "+500",
      startDate: "@HOY()",
      dueDay: "-5",
    };
    const row = of(
      run({ people: base.people, properties: base.properties, contracts: base.contracts }),
      "contracts",
    )[0]!;
    expect(codes(row)).toEqual(
      expect.arrayContaining([
        "baseRentAmount:INVALID_AMOUNT",
        "depositAmount:INVALID_AMOUNT",
        "startDate:INVALID_DATE",
        "dueDay:INVALID_NUMBER",
      ]),
    );
    // En un campo de texto se importa como texto, tal cual.
    const text = exampleRows();
    text.people[0] = { ...text.people[0]!, name: "=cmd|' /C calc'!A0", address: "@SUM(1)" };
    const person = run({ people: text.people })[0]!;
    expect(person.status).toBe("valid");
    expect(person.data).toMatchObject({ name: "=cmd|' /C calc'!A0", address: "@SUM(1)" });
  });

  it("los errores guardan solo campo y codigo: ningun valor de la celda aparece en ellos", () => {
    const secret = "ValorSecreto-9988";
    const base = exampleRows();
    base.people[0] = {
      ...base.people[0]!,
      email: secret,
      phone: secret,
      cbuAlias: secret,
      documentNumber: secret,
    };
    const rows = run({ people: base.people });
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain(secret);
    for (const row of rows) {
      for (const error of row.errors) expect(Object.keys(error).sort()).toEqual(["code", "field"]);
    }
  });

  it("una columna opcional que falta no es error", () => {
    const base = exampleRows();
    delete base.people[0]!.email;
    expect(run({ people: base.people })[0]!.status).toBe("valid");
  });
});

describe("L20-06 · personas repetidas o ya existentes", () => {
  it("la segunda fila con el mismo documento es DUPLICATE_IN_FILE (aunque cambie el formato)", () => {
    const base = exampleRows();
    const second = { ...base.people[0]!, name: "Otra Ana", documentNumber: "20.123.456" };
    const rows = of(run({ people: [base.people[0]!, second] }), "people");
    expect(rows[0]!.status).toBe("valid");
    expect(codes(rows[1])).toEqual(["documentNumber:DUPLICATE_IN_FILE"]);
  });

  it("el mismo numero con otro tipo de documento no es un duplicado", () => {
    const base = exampleRows();
    const second = { ...base.people[0]!, documentType: "pasaporte", documentNumber: "20123456" };
    const rows = of(run({ people: [base.people[0]!, second] }), "people");
    expect(rows.map((r) => r.status)).toEqual(["valid", "valid"]);
  });

  it("una persona que ya existe en el sistema es ALREADY_EXISTS", () => {
    const rows = run(
      { people: exampleRows().people },
      { people: new Map([[personKey("dni", "20123456"), { usable: true }]]) },
    );
    expect(codes(rows[0])).toEqual(["documentNumber:ALREADY_EXISTS"]);
  });
});

describe("L20-07 · referencias entre hojas", () => {
  it("un inmueble con un propietario que no esta en el archivo ni en el sistema: REFERENCE_NOT_FOUND", () => {
    const base = exampleRows();
    const rows = run({ properties: base.properties });
    expect(codes(of(rows, "properties")[0])).toEqual(["owner1DocumentNumber:REFERENCE_NOT_FOUND"]);
  });

  it("un propietario ya cargado en el sistema se resuelve (y uno archivado no)", () => {
    const base = exampleRows();
    const usable = run(
      { properties: base.properties },
      { people: new Map([[personKey("dni", "20123456"), { usable: true }]]) },
    );
    expect(usable[0]!.status).toBe("valid");
    const archived = run(
      { properties: base.properties },
      { people: new Map([[personKey("dni", "20123456"), { usable: false }]]) },
    );
    expect(codes(archived[0])).toEqual(["owner1DocumentNumber:REFERENCE_IN_ERROR"]);
  });

  it("un contrato que apunta a un inmueble o a un inquilino inexistente", () => {
    const base = exampleRows();
    base.contracts[0] = {
      ...base.contracts[0]!,
      propertyRef: "INM-999",
      lesseeDocumentNumber: "30111222",
    };
    const rows = run({
      people: base.people,
      properties: base.properties,
      contracts: base.contracts,
    });
    expect(codes(of(rows, "contracts")[0])).toEqual(
      expect.arrayContaining([
        "propertyRef:REFERENCE_NOT_FOUND",
        "lesseeDocumentNumber:REFERENCE_NOT_FOUND",
      ]),
    );
  });

  it("referirse a una fila del archivo que tiene errores es REFERENCE_IN_ERROR, no NOT_FOUND", () => {
    const base = exampleRows();
    base.people[0] = { ...base.people[0]!, email: "mal" };
    const rows = run({
      people: base.people,
      properties: base.properties,
      contracts: base.contracts,
    });
    expect(codes(of(rows, "properties")[0])).toEqual(["owner1DocumentNumber:REFERENCE_IN_ERROR"]);
    expect(codes(of(rows, "contracts")[0])).toEqual(
      expect.arrayContaining([
        "propertyRef:REFERENCE_IN_ERROR",
        "lesseeDocumentNumber:REFERENCE_IN_ERROR",
      ]),
    );
  });

  it("un inmueble o contrato con el codigo repetido: la segunda fila es DUPLICATE_IN_FILE", () => {
    const base = exampleRows();
    const rows = run({
      people: base.people,
      properties: [base.properties[0]!, { ...base.properties[0]!, address: "Otra 456" }],
      contracts: [
        base.contracts[0]!,
        { ...base.contracts[0]!, startDate: "2030-01-01", endDate: "2031-01-01" },
      ],
    });
    expect(codes(of(rows, "properties")[1])).toEqual(["ref:DUPLICATE_IN_FILE"]);
    expect(codes(of(rows, "contracts")[1])).toEqual(["ref:DUPLICATE_IN_FILE"]);
    expect(of(rows, "properties")[0]!.status).toBe("valid");
  });

  it("las hojas de saldos que apuntan a un contrato inexistente o con errores", () => {
    const base = exampleRows();
    const missing = run({
      opening_lessee: base.opening_lessee,
      opening_deposit: base.opening_deposit,
      opening_owner: base.opening_owner,
    });
    expect(codes(of(missing, "opening_lessee")[0])).toEqual(["contractRef:REFERENCE_NOT_FOUND"]);
    expect(codes(of(missing, "opening_deposit")[0])).toEqual(["contractRef:REFERENCE_NOT_FOUND"]);
    expect(codes(of(missing, "opening_owner")[0])).toEqual([
      "ownerDocumentNumber:REFERENCE_NOT_FOUND",
    ]);
    base.contracts[0] = { ...base.contracts[0]!, currency: "XXX" };
    const broken = run({ ...base });
    expect(codes(of(broken, "opening_lessee")[0])).toEqual(["contractRef:REFERENCE_IN_ERROR"]);
    expect(codes(of(broken, "opening_deposit")[0])).toEqual(["contractRef:REFERENCE_IN_ERROR"]);
  });

  it("un contrato solo puede apuntar a un inmueble del mismo archivo", () => {
    const base = exampleRows();
    const rows = run(
      { people: base.people, contracts: base.contracts },
      { people: new Map([[personKey("dni", "20123456"), { usable: true }]]) },
    );
    expect(codes(of(rows, "contracts")[0])).toContain("propertyRef:REFERENCE_NOT_FOUND");
  });
});

describe("L20-08 · propietarios que no suman 100 %", () => {
  it("el error cae en la fila del inmueble", () => {
    const base = exampleRows();
    base.properties[0] = {
      ...base.properties[0]!,
      owner1ShareBp: "60",
      owner2DocumentType: "dni",
      owner2DocumentNumber: "30111222",
      owner2ShareBp: "30",
    };
    const rows = run({ people: base.people, properties: base.properties });
    const row = of(rows, "properties")[0]!;
    expect(row.status).toBe("error");
    expect(codes(row)).toContain("owner1ShareBp:OWNER_SHARES_INVALID");
  });

  it("dos propietarios que si suman 100 y se resuelven", () => {
    const base = exampleRows();
    base.people.push({ ...base.people[0]!, name: "Luis Pérez", documentNumber: "30111222" });
    base.properties[0] = {
      ...base.properties[0]!,
      owner1ShareBp: "50",
      owner2DocumentType: "dni",
      owner2DocumentNumber: "30111222",
      owner2ShareBp: "50",
    };
    const rows = run({ people: base.people, properties: base.properties });
    expect(of(rows, "properties")[0]!.status).toBe("valid");
  });

  it("un propietario a medias marca las celdas que faltan", () => {
    const base = exampleRows();
    base.properties[0] = { ...base.properties[0]!, owner2DocumentNumber: "30111222" };
    const row = of(run({ people: base.people, properties: base.properties }), "properties")[0]!;
    expect(codes(row)).toEqual(
      expect.arrayContaining(["owner2DocumentType:REQUIRED", "owner2ShareBp:REQUIRED"]),
    );
  });
});

describe("reglas contra el catalogo y entre contratos", () => {
  it("un tipo de inmueble que no esta en el catalogo", () => {
    const base = exampleRows();
    base.properties[0] = { ...base.properties[0]!, propertyType: "castillo" };
    const rows = run({ people: base.people, properties: base.properties });
    expect(codes(of(rows, "properties")[0])).toEqual(["propertyType:PROPERTY_TYPE_UNKNOWN"]);
  });

  it("un contrato que ya termino", () => {
    const base = exampleRows();
    base.contracts[0] = { ...base.contracts[0]!, startDate: "2024-01-01", endDate: "2026-11-10" };
    const rows = run({
      people: base.people,
      properties: base.properties,
      contracts: base.contracts,
    });
    expect(codes(of(rows, "contracts")[0])).toEqual(["endDate:CONTRACT_ALREADY_ENDED"]);
    // Termina hoy: sigue vigente.
    base.contracts[0] = { ...base.contracts[0]!, endDate: "2026-11-11" };
    const today = run({
      people: base.people,
      properties: base.properties,
      contracts: base.contracts,
    });
    expect(of(today, "contracts")[0]!.status).toBe("valid");
  });

  it("dos contratos del mismo inmueble que se solapan: el segundo es CONTRACT_OVERLAP", () => {
    const base = exampleRows();
    const second = {
      ...base.contracts[0]!,
      ref: "CTR-002",
      startDate: "2027-06-01",
      endDate: "2029-06-01",
    };
    const rows = run({
      people: base.people,
      properties: base.properties,
      contracts: [base.contracts[0]!, second],
    });
    expect(codes(of(rows, "contracts")[1])).toEqual(["startDate:CONTRACT_OVERLAP"]);
    const after = { ...second, startDate: "2028-03-01", endDate: "2030-02-28" };
    const ok = run({
      people: base.people,
      properties: base.properties,
      contracts: [base.contracts[0]!, after],
    });
    expect(of(ok, "contracts").map((r) => r.status)).toEqual(["valid", "valid"]);
  });
});

describe("saldos iniciales", () => {
  const withContract = () => {
    const base = exampleRows();
    return base;
  };

  it("una cuota fuera de la vigencia del contrato es PERIOD_OUT_OF_RANGE", () => {
    const base = withContract();
    base.opening_lessee = [
      { ...base.opening_lessee[0]!, periodMonth: "2026-02", dueDate: "2026-02-10" },
      { ...base.opening_lessee[0]!, periodMonth: "2028-03", dueDate: "2028-03-10" },
      { ...base.opening_lessee[0]!, periodMonth: "2026-03", dueDate: "2026-03-10" },
    ];
    const rows = of(run(base), "opening_lessee");
    expect(codes(rows[0])).toEqual(["periodMonth:PERIOD_OUT_OF_RANGE"]);
    expect(codes(rows[1])).toEqual(["periodMonth:PERIOD_OUT_OF_RANGE"]);
    expect(rows[2]!.status).toBe("valid");
  });

  it("la misma cuota dos veces es un duplicado; un saldo de propietario repetido tambien", () => {
    const base = withContract();
    base.opening_lessee = [base.opening_lessee[0]!, { ...base.opening_lessee[0]! }];
    base.opening_owner = [base.opening_owner[0]!, { ...base.opening_owner[0]! }];
    base.opening_deposit = [base.opening_deposit[0]!, { ...base.opening_deposit[0]! }];
    const rows = run(base);
    expect(codes(of(rows, "opening_lessee")[1])).toEqual(["periodMonth:DUPLICATE_IN_FILE"]);
    expect(codes(of(rows, "opening_owner")[1])).toEqual(["ownerDocumentNumber:DUPLICATE_IN_FILE"]);
    expect(codes(of(rows, "opening_deposit")[1])).toEqual(["contractRef:DUPLICATE_IN_FILE"]);
  });

  it("el mismo propietario en otra moneda no es un duplicado", () => {
    const base = withContract();
    base.opening_owner = [base.opening_owner[0]!, { ...base.opening_owner[0]!, currency: "USD" }];
    expect(of(run(base), "opening_owner").map((r) => r.status)).toEqual(["valid", "valid"]);
  });

  it("un deposito que no coincide con el del contrato es DEPOSIT_AMOUNT_MISMATCH", () => {
    const base = withContract();
    base.opening_deposit = [{ ...base.opening_deposit[0]!, amount: "400000" }];
    expect(codes(of(run(base), "opening_deposit")[0])).toEqual(["amount:DEPOSIT_AMOUNT_MISMATCH"]);
  });

  it("una caja repetida en el archivo o que ya existe (sin importar mayusculas ni espacios)", () => {
    const base = withContract();
    const again = { ...base.opening_cash[0]!, name: "  BANCO TERCEROS " };
    base.opening_cash = [base.opening_cash[0]!, again];
    const dup = of(run(base), "opening_cash");
    expect(dup[0]!.status).toBe("valid");
    expect(codes(dup[1])).toEqual(["name:DUPLICATE_IN_FILE"]);
    base.opening_cash = [base.opening_cash[0]!];
    const existing = run(base, { cashNames: new Set([cashNameKey("banco terceros")]) });
    expect(codes(of(existing, "opening_cash")[0])).toEqual(["name:ALREADY_EXISTS"]);
  });

  it("los asientos de apertura solo suman las filas validas y avisan del deficit de cobertura", () => {
    const base = withContract();
    base.opening_cash[0] = { ...base.opening_cash[0]!, amount: "100000" };
    base.opening_owner[0] = { ...base.opening_owner[0]!, amount: "900000" };
    const rows = run(base);
    const [ars] = computeImportOpening(rows);
    expect(ars!.warnings).toEqual(["OPENING_COVERAGE_DEFICIT", "OPENING_EQUITY_NEGATIVE"]);
    // Una fila con error no suma.
    base.opening_owner[0] = { ...base.opening_owner[0]!, ownerDocumentNumber: "99999999" };
    const [noOwner] = computeImportOpening(run(base));
    expect(noOwner!.ownerPayable).toBe(0);
  });

  it("cada moneda tiene su propio asiento", () => {
    const base = withContract();
    base.opening_owner = [
      base.opening_owner[0]!,
      { ...base.opening_owner[0]!, currency: "USD", amount: "10" },
    ];
    const opening = computeImportOpening(run(base));
    expect(opening.map((o) => o.currency)).toEqual(["ARS", "USD"]);
  });
});

// --- GM6-04 ---
describe("telefono de una persona: la vista previa dice lo mismo que el worker (GM6-04)", () => {
  const person = (phone: string): SheetRows => ({
    people: [{ ...exampleRows().people[0]!, phone }],
  });

  it("un telefono que no se puede normalizar a E.164 es INVALID_PHONE en la vista previa, no una falla al aplicar", () => {
    // 8 digitos pasan el schema crudo (solo mira caracteres y largo) pero no son un numero argentino posible.
    const [row] = of(run(person("1234 5678")), "people");
    expect(row!.status).toBe("error");
    expect(codes(row)).toEqual(["phone:INVALID_PHONE"]);
    expect(row!.data).toBeNull();
  });

  it("un telefono argentino valido, con o sin codigo de pais, pasa", () => {
    for (const phone of ["351 555 0100", "+54 9 351 555 0100", "(0351) 15 555 0100"]) {
      const [row] = of(run(person(phone)), "people");
      expect(codes(row), phone).toEqual([]);
      expect(row!.status).toBe("valid");
    }
  });
});
// --- fin GM6-04 ---
