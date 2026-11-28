import { describe, expect, it } from "vitest";
import { collectKeys, ID } from "../../collect-keys.fixtures.js";
import {
  ACTIVE_CONTRACTS_CSV_COLUMNS,
  ActiveContractsReportDtoSchema,
  ActiveContractsReportQuerySchema,
  DELINQUENCY_CSV_COLUMNS,
  DelinquencyReportDtoSchema,
  DelinquencyReportQuerySchema,
  LEDGER_CSV_COLUMNS,
  LEDGER_CSV_MAX_RANGE_DAYS,
  LEDGER_EXPORT_AUDIT_ACTION,
  LEDGER_CSV_EXPORTS_PER_HOUR,
  LedgerCsvQuerySchema,
  LedgerCsvRowSchema,
  LedgerExportAuditSchema,
  ledgerCsvFileName,
  ledgerCsvTrialBalance,
  summarizeLedgerCsvRows,
  toCsv,
  type ActiveContractRowDto,
  type DelinquencyRowDto,
  type LedgerCsvRow,
} from "../../index.js";

describe("DelinquencyReportQuerySchema", () => {
  it("por defecto: json, desde 1 día de atraso, primera página", () => {
    const q = DelinquencyReportQuerySchema.parse({});
    expect(q).toMatchObject({ format: "json", minDays: 1, page: 1 });
    expect(q.asOf).toBeUndefined();
  });

  it("valida fecha, moneda, formato y los días de atraso (entero de 0 a 3650)", () => {
    expect(
      DelinquencyReportQuerySchema.safeParse({
        asOf: "2026-09-30",
        minDays: "30",
        currency: "USD",
        format: "csv",
      }).success,
    ).toBe(true);
    for (const bad of [
      { asOf: "2026-02-30" },
      { minDays: "-1" },
      { minDays: "1.5" },
      { minDays: "3651" },
      { currency: "EUR" },
      { format: "xlsx" },
    ]) {
      expect(DelinquencyReportQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("ActiveContractsReportQuerySchema", () => {
  it("moneda y formato opcionales", () => {
    expect(ActiveContractsReportQuerySchema.parse({}).format).toBe("json");
    expect(
      ActiveContractsReportQuerySchema.safeParse({ currency: "ARS", format: "csv" }).success,
    ).toBe(true);
    expect(ActiveContractsReportQuerySchema.safeParse({ format: "pdf" }).success).toBe(false);
  });
});

describe("LedgerCsvQuerySchema (rango máximo de 366 días)", () => {
  it("acepta un mes y un año completo bisiesto (366 días)", () => {
    expect(LedgerCsvQuerySchema.safeParse({ from: "2026-09-01", to: "2026-09-30" }).success).toBe(
      true,
    );
    expect(LedgerCsvQuerySchema.safeParse({ from: "2028-01-01", to: "2028-12-31" }).success).toBe(
      true,
    );
    expect(LedgerCsvQuerySchema.safeParse({ from: "2026-09-01", to: "2026-09-01" }).success).toBe(
      true,
    );
  });

  it("rechaza un rango de 367 días", () => {
    const bad = LedgerCsvQuerySchema.safeParse({ from: "2028-01-01", to: "2029-01-01" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe(
      `El rango no puede superar los ${LEDGER_CSV_MAX_RANGE_DAYS} días`,
    );
    expect(LedgerCsvQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-02" }).success).toBe(
      false,
    );
  });

  it("el rango es obligatorio, no puede ir al revés y las fechas deben existir", () => {
    expect(LedgerCsvQuerySchema.safeParse({}).success).toBe(false);
    expect(LedgerCsvQuerySchema.safeParse({ from: "2026-09-01" }).success).toBe(false);
    const reversed = LedgerCsvQuerySchema.safeParse({ from: "2026-09-30", to: "2026-09-01" });
    expect(reversed.success).toBe(false);
    expect(reversed.error?.issues[0]?.message).toBe(
      "La fecha «desde» no puede ser posterior a «hasta»",
    );
    expect(LedgerCsvQuerySchema.safeParse({ from: "2026-02-30", to: "2026-03-01" }).success).toBe(
      false,
    );
  });

  it("topes de la exportación y su AuditLog: solo el rango y la cantidad de filas, sin datos personales", () => {
    expect(LEDGER_CSV_EXPORTS_PER_HOUR).toBe(5);
    expect(LEDGER_EXPORT_AUDIT_ACTION).toBe("management.ledger.exported");
    expect(
      LedgerExportAuditSchema.safeParse({ from: "2026-09-01", to: "2026-09-30", rows: 120 })
        .success,
    ).toBe(true);
    expect(
      LedgerExportAuditSchema.safeParse({
        from: "2026-09-01",
        to: "2026-09-30",
        rows: 120,
        user: "Ana",
      }).success,
    ).toBe(false);
    expect(
      LedgerExportAuditSchema.safeParse({ from: "2026-09-01", to: "2026-09-30", rows: -1 }).success,
    ).toBe(false);
  });

  it("el nombre del archivo solo lleva fechas validadas", () => {
    expect(ledgerCsvFileName("2026-09-01", "2026-09-30")).toBe(
      "libro-diario-2026-09-01_2026-09-30.csv",
    );
    expect(() => ledgerCsvFileName("../../etc/passwd", "2026-09-30")).toThrow();
  });
});

describe("morosidad", () => {
  const row = {
    contractId: ID.a,
    contractNumber: 4,
    property: { id: ID.b, address: "Av. Siempreviva 742" },
    lessee: { id: ID.c, name: "Pérez, Ana" },
    currency: "ARS",
    oldestDueDate: "2026-08-10",
    daysOverdue: 51,
    overdueInstallments: 2,
    capitalOverdue: 100_000_000,
    lateFeeAccrued: 5_100_000,
    totalDue: 105_100_000,
    lastPaymentOn: null,
  } satisfies DelinquencyRowDto;
  const report = {
    items: [row],
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
    asOf: "2026-09-30",
    minDays: 1,
    currency: null,
    totals: [
      {
        currency: "ARS",
        contracts: 1,
        capitalOverdue: 100_000_000,
        lateFeeAccrued: 5_100_000,
        totalDue: 105_100_000,
      },
    ],
  };

  it("acepta el reporte y exige que total = capital + punitorios, en la fila y en los totales", () => {
    expect(DelinquencyReportDtoSchema.safeParse(report).success).toBe(true);
    expect(
      DelinquencyReportDtoSchema.safeParse({ ...report, items: [{ ...row, totalDue: 1 }] }).success,
    ).toBe(false);
    expect(
      DelinquencyReportDtoSchema.safeParse({
        ...report,
        totals: [{ ...report.totals[0], totalDue: 1 }],
      }).success,
    ).toBe(false);
  });

  it("los montos son enteros y sin decimales; los días de atraso, al menos 1", () => {
    expect(
      DelinquencyReportDtoSchema.safeParse({ ...report, items: [{ ...row, capitalOverdue: 10.5 }] })
        .success,
    ).toBe(false);
    expect(
      DelinquencyReportDtoSchema.safeParse({ ...report, items: [{ ...row, daysOverdue: 0 }] })
        .success,
    ).toBe(false);
  });

  it("el CSV usa importes decimales y neutraliza nombres y direcciones", () => {
    const csv = toCsv(DELINQUENCY_CSV_COLUMNS, [
      row,
      {
        ...row,
        lessee: { id: ID.c, name: '=HYPERLINK("http://evil")' },
        property: { id: ID.b, address: "+1" },
      },
    ]);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe(
      "contrato,inmueble,inquilino,moneda,vencimiento_mas_antiguo,dias_de_atraso,cuotas_vencidas,capital,punitorios,total,ultimo_cobro",
    );
    expect(lines[1]).toBe(
      '4,Av. Siempreviva 742,"Pérez, Ana",ARS,2026-08-10,51,2,1000000.00,51000.00,1051000.00,',
    );
    expect(lines[2]).toContain("'+1");
    expect(lines[2]).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});

describe("contratos vigentes", () => {
  const row = {
    contractId: ID.a,
    contractNumber: 4,
    property: { id: ID.b, address: "Av. Siempreviva 742" },
    lessee: { id: ID.c, name: "Pérez" },
    owners: [
      { person: { id: ID.d, name: "García" }, shareBp: 6000 },
      { person: { id: ID.a, name: "López" }, shareBp: 4000 },
    ],
    startDate: "2026-01-01",
    endDate: "2028-12-31",
    currency: "ARS",
    currentRentAmount: 50_000_000,
    indexType: "icl",
    adminFeeBp: 600,
  } satisfies ActiveContractRowDto;
  const report = {
    asOf: "2026-09-30",
    currency: null,
    rows: [
      row,
      { ...row, contractId: ID.b, contractNumber: 5, currency: "USD", currentRentAmount: 80_000 },
    ],
    totals: [
      { currency: "ARS", contracts: 1, currentRentTotal: 50_000_000 },
      { currency: "USD", contracts: 1, currentRentTotal: 80_000 },
    ],
  };

  it("acepta el reporte y exige que los totales por moneda salgan de las filas", () => {
    expect(ActiveContractsReportDtoSchema.safeParse(report).success).toBe(true);
    expect(
      ActiveContractsReportDtoSchema.safeParse({
        ...report,
        totals: [{ currency: "ARS", contracts: 2, currentRentTotal: 50_000_000 }],
      }).success,
    ).toBe(false);
    expect(
      ActiveContractsReportDtoSchema.safeParse({
        ...report,
        totals: [{ currency: "ARS", contracts: 1, currentRentTotal: 1 }],
      }).success,
    ).toBe(false);
  });

  it("el CSV lista a los titulares con su porcentaje y neutraliza cada nombre", () => {
    const csv = toCsv(ACTIVE_CONTRACTS_CSV_COLUMNS, [
      row,
      { ...row, owners: [{ person: { id: ID.d, name: "=cmd|x" }, shareBp: 10_000 }] },
    ]);
    const lines = csv.trim().split("\r\n");
    expect(lines[1]).toBe(
      "4,Av. Siempreviva 742,Pérez,García (60 %) / López (40 %),2026-01-01,2028-12-31,ARS,500000.00,icl,6",
    );
    expect(lines[2]).toContain("'=cmd|x (100 %)");
  });

  it("ningún DTO de reporte expone el tenant ni datos sensibles de las personas", () => {
    const keys = [
      ...collectKeys(DelinquencyReportDtoSchema),
      ...collectKeys(ActiveContractsReportDtoSchema),
    ];
    for (const forbidden of ["tenantId", "email", "phone", "cbu", "documentNumber"]) {
      expect(keys).not.toContain(forbidden);
    }
  });
});

describe("libro diario en CSV (FUN-31)", () => {
  const T1 = ID.a;
  const T2 = ID.b;
  const row = (over: Partial<LedgerCsvRow>): LedgerCsvRow => ({
    occurredOn: "2026-09-08",
    transactionId: T1,
    lineNo: 1,
    kind: "lease_payment",
    sourceType: "lease_payment",
    sourceId: ID.c,
    accountCode: "1.2",
    accountLabel: "Banco – fondos de terceros",
    currency: "ARS",
    direction: "debit",
    amount: 50_000_000,
    reversesTransactionId: null,
    reasonCode: null,
    ...over,
  });
  /** El cobro y el gasto de CO-04, en el libro. */
  const rows: LedgerCsvRow[] = [
    row({}),
    row({
      lineNo: 2,
      accountCode: "1.4",
      accountLabel: "Inquilino – a cobrar · contrato 4",
      direction: "credit",
    }),
    row({
      transactionId: T2,
      kind: "expense_register",
      sourceType: "expense",
      occurredOn: "2026-09-12",
      accountCode: "2.1",
      accountLabel: "Propietario – a pagar · García",
      amount: 2_400_000,
    }),
    row({
      transactionId: T2,
      kind: "expense_register",
      sourceType: "expense",
      occurredOn: "2026-09-12",
      lineNo: 2,
      accountCode: "2.4",
      accountLabel: "Proveedores – a pagar · plomero",
      direction: "credit",
      amount: 2_400_000,
    }),
  ];

  it("la fila valida su forma: importes positivos y enteros, ids, moneda y motivo codificado", () => {
    expect(rows.every((r) => LedgerCsvRowSchema.safeParse(r).success)).toBe(true);
    expect(LedgerCsvRowSchema.safeParse(row({ amount: 0 })).success).toBe(false);
    expect(LedgerCsvRowSchema.safeParse(row({ amount: -5 })).success).toBe(false);
    expect(LedgerCsvRowSchema.safeParse(row({ amount: 1.5 })).success).toBe(false);
    expect(LedgerCsvRowSchema.safeParse(row({ currency: "EUR" as never })).success).toBe(false);
    expect(LedgerCsvRowSchema.safeParse(row({ reasonCode: "texto libre" as never })).success).toBe(
      false,
    );
  });

  it("el encabezado y las filas: débito en `debe`, crédito en `haber`, importes con dos decimales", () => {
    const csv = toCsv(LEDGER_CSV_COLUMNS, rows).trim().split("\r\n");
    expect(csv[0]).toBe(
      "fecha,asiento,linea,tipo,origen,origen_id,cuenta,descripcion_cuenta,moneda,debe,haber,revierte,motivo",
    );
    expect(csv[1]).toBe(
      `2026-09-08,${T1},1,lease_payment,lease_payment,${ID.c},1.2,Banco – fondos de terceros,ARS,500000.00,,,`,
    );
    expect(csv[2]).toContain(",ARS,,500000.00,,");
    expect(csv).toHaveLength(5);
  });

  it("un nombre de persona en la descripción de la cuenta se neutraliza", () => {
    const csv = toCsv(LEDGER_CSV_COLUMNS, [
      row({ accountLabel: '=HYPERLINK("http://evil","x")' }),
      row({ accountLabel: "@García" }),
    ]);
    expect(csv).not.toMatch(/,=HYPERLINK/);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csv).toContain(",'@García,");
  });

  it("una reversa muestra qué revierte y el motivo codificado", () => {
    const csv = toCsv(LEDGER_CSV_COLUMNS, [
      row({
        kind: "reversal",
        reversesTransactionId: T2,
        reasonCode: "wrong_amount",
        direction: "credit",
      }),
    ]);
    expect(csv.trim().split("\r\n")[1]).toMatch(new RegExp(`,${T2},wrong_amount$`));
  });

  it("débitos = créditos por moneda (INV-01) y el balance de comprobación se reconstruye", () => {
    expect(summarizeLedgerCsvRows(rows)).toEqual([
      { currency: "ARS", debit: 52_400_000n, credit: 52_400_000n, balanced: true },
    ]);
    expect(ledgerCsvTrialBalance(rows).map((r) => [r.accountCode, r.net])).toEqual([
      ["1.2", 50_000_000n],
      ["1.4", -50_000_000n],
      ["2.1", 2_400_000n],
      ["2.4", -2_400_000n],
    ]);
    const net = ledgerCsvTrialBalance(rows).reduce((s, r) => s + r.net, 0n);
    expect(net).toBe(0n);
  });

  it("detecta un libro descuadrado y separa las monedas", () => {
    const unbalanced = [...rows, row({ currency: "USD", amount: 100 })];
    const totals = summarizeLedgerCsvRows(unbalanced);
    expect(totals.map((t) => [t.currency, t.balanced])).toEqual([
      ["ARS", true],
      ["USD", false],
    ]);
  });

  it("sin filas no hay totales", () => {
    expect(summarizeLedgerCsvRows([])).toEqual([]);
    expect(ledgerCsvTrialBalance([])).toEqual([]);
    expect(toCsv(LEDGER_CSV_COLUMNS, []).trim().split("\r\n")).toHaveLength(1);
  });
});
