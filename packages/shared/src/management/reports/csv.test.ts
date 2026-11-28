import { describe, expect, it } from "vitest";
import {
  CSV_BOM,
  CSV_NEWLINE,
  csvAmountCell,
  csvCell,
  csvDataRow,
  csvHeader,
  csvRow,
  csvSafeCell,
  toCsv,
  type CsvColumn,
} from "../../index.js";

describe("csvSafeCell (SEC-32): inyección de fórmulas", () => {
  it.each([
    ["=CMD|' /C calc'!A0", "'=CMD|' /C calc'!A0"],
    ['=HYPERLINK("http://evil")', '"\'=HYPERLINK(""http://evil"")"'],
    ["+54 9 351 555", "'+54 9 351 555"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=1+1", "'\t=1+1"],
    ["\r=1+1", '"\'\r=1+1"'],
  ])("neutraliza %j con una comilla simple delante", (input, expected) => {
    expect(csvSafeCell(input)).toBe(expected);
  });

  it("cada disparador, solo o seguido de texto, queda precedido por la comilla", () => {
    for (const trigger of ["=", "+", "-", "@", "\t", "\r"]) {
      for (const text of [trigger, `${trigger}x`, `${trigger}1+1`]) {
        const safe = csvSafeCell(text);
        // Sin comillas de campo, el primer carácter es la comilla simple; con ellas, el segundo.
        const first = safe.startsWith('"') ? safe[1] : safe[0];
        expect(first, JSON.stringify(text)).toBe("'");
      }
    }
  });

  it("un texto común no se toca", () => {
    for (const text of [
      "García",
      "Av. Siempreviva 742",
      "Cobro 09/2026",
      "x=1",
      "a-b",
      "a+b",
      "a@b.com",
    ]) {
      expect(csvSafeCell(text)).toBe(text);
    }
    expect(csvSafeCell("")).toBe("");
  });

  it("los campos con comas, comillas o saltos de línea van entrecomillados con las comillas duplicadas", () => {
    expect(csvSafeCell("López, Juan")).toBe('"López, Juan"');
    expect(csvSafeCell('Dijo "hola"')).toBe('"Dijo ""hola"""');
    expect(csvSafeCell("línea 1\nlínea 2")).toBe('"línea 1\nlínea 2"');
    expect(csvSafeCell("línea 1\r\nlínea 2")).toBe('"línea 1\r\nlínea 2"');
  });

  it("neutraliza y entrecomilla a la vez cuando hace falta", () => {
    expect(csvSafeCell("=A1,B1")).toBe('"\'=A1,B1"');
  });

  it("solo una fórmula al principio es peligrosa: una comilla ya existente no se duplica ni se salta", () => {
    expect(csvSafeCell("'=1+1")).toBe("'=1+1");
    expect(csvSafeCell(" =1+1")).toBe(" =1+1");
  });

  it("quita los caracteres de control que no son separadores", () => {
    expect(csvSafeCell("a\u0000b\u0007c\u007fd")).toBe("abcd");
  });

  it("solo recibe texto", () => {
    expect(() => csvSafeCell(5 as unknown as string)).toThrow(TypeError);
  });
});

describe("importes y celdas", () => {
  it("un monto en centavos pasa a decimal con dos decimales y punto, con su signo", () => {
    expect(csvAmountCell(123_456).csvNumeric).toBe("1234.56");
    expect(csvAmountCell(5).csvNumeric).toBe("0.05");
    expect(csvAmountCell(0).csvNumeric).toBe("0.00");
    expect(csvAmountCell(-5).csvNumeric).toBe("-0.05");
    expect(csvAmountCell(-25_800_000).csvNumeric).toBe("-258000.00");
    expect(csvAmountCell(9_000_000_000_000_000n).csvNumeric).toBe("90000000000000.00");
  });

  it("un monto que no es entero seguro es un error: nunca se redondea un float", () => {
    expect(() => csvAmountCell(10.5)).toThrow(RangeError);
    expect(() => csvAmountCell(Number.MAX_SAFE_INTEGER + 2)).toThrow(RangeError);
    expect(() => csvAmountCell(Number.NaN)).toThrow(RangeError);
  });

  it("un importe negativo no se neutraliza: es un número del sistema, no un texto", () => {
    expect(csvCell(csvAmountCell(-500))).toBe("-5.00");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(-5n)).toBe("-5");
    // El mismo texto sí se neutraliza.
    expect(csvCell("-5.00")).toBe("'-5.00");
  });

  it("vacío, booleanos y números", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(false)).toBe("false");
    expect(csvCell(42)).toBe("42");
    expect(() => csvCell(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("no se puede colar un texto con forma de importe: solo `csvAmountCell` lo crea y se valida", () => {
    expect(() => csvCell({ csvNumeric: "=1+1" })).toThrow(RangeError);
    expect(() => csvCell({ csvNumeric: "1,5" })).toThrow(RangeError);
    expect(() => csvCell({} as never)).toThrow(TypeError);
  });
});

describe("filas y archivo", () => {
  type Row = { name: string; amount: number; note: string | null };
  const columns: CsvColumn<Row>[] = [
    { header: "nombre", cell: (r) => r.name },
    { header: "monto", cell: (r) => csvAmountCell(r.amount) },
    { header: "nota", cell: (r) => r.note },
  ];

  it("arma el encabezado y las filas, con CRLF y un salto de línea final", () => {
    const csv = toCsv(columns, [
      { name: "García", amount: 25_800_000, note: null },
      { name: "López, Ana", amount: -100, note: "ok" },
    ]);
    expect(csv).toBe(
      ["nombre,monto,nota", "García,258000.00,", '"López, Ana",-1.00,ok'].join(CSV_NEWLINE) +
        CSV_NEWLINE,
    );
    expect(csvHeader(columns)).toBe("nombre,monto,nota");
    expect(csvDataRow(columns, { name: "x", amount: 1, note: "y" })).toBe("x,0.01,y");
  });

  it("un nombre malicioso nunca sale como fórmula, en ninguna celda", () => {
    const csv = toCsv(columns, [
      { name: '=HYPERLINK("http://evil","clic")', amount: 1, note: "@cmd" },
      { name: "+1", amount: 1, note: "-1" },
    ]);
    for (const line of csv.trim().split(CSV_NEWLINE).slice(1)) {
      for (const cell of line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
        expect(/^"?[=+\-@\t\r]/.test(cell), cell).toBe(false);
      }
    }
  });

  it("la marca de orden de bytes es opcional", () => {
    expect(toCsv(columns, [], { bom: true }).startsWith(CSV_BOM)).toBe(true);
    expect(toCsv(columns, []).startsWith(CSV_BOM)).toBe(false);
    expect(toCsv(columns, [])).toBe(`nombre,monto,nota${CSV_NEWLINE}`);
  });

  it("csvRow neutraliza cada celda de texto de una fila suelta", () => {
    expect(csvRow(["=1", 2, "a,b", null])).toBe(`'=1,2,"a,b",`);
  });
});
