import {
  IMPORT_SHEETS,
  IMPORT_TEMPLATE,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  renderImportTemplateCsv,
} from "@smartprop/shared";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  TEST_STYLES_XML,
  buildCsv,
  buildXlsx,
  buildXlsxFromRows,
  exampleRows,
  patchDeclaredCrc,
  patchDeclaredSize,
  patchEncrypted,
  rawCsv,
  sheetCells,
  worksheetXml,
} from "../../../test-utils/import-fixtures.js";
import { ImportFileError } from "./management-imports.errors.js";
import { parseImportFile, readCsvRecords } from "./management-imports.parse.js";
import {
  MAX_CELL_ELEMENTS,
  MAX_SHARED_STRINGS,
  excelSerialToDay,
  shiftDecimalTwo,
} from "./management-imports.parse-xlsx.js";
import { renderImportTemplate, renderImportTemplateXlsx } from "./management-imports.template.js";
import {
  crc32,
  newZipBudget,
  readZipEntries,
  readZipEntry,
  type ZipEntry,
} from "./management-imports.zip.js";

/**
 * Lectura de la planilla (GM6-03; L20-01 a L20-03, L20-18; SEC-31). Sin base de datos: CSV seccionado (O-69), `.xlsx` sin formulas, y
 * los archivos hostiles que se rechazan sin evaluar nada.
 */

const kindOf = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (error) {
    if (error instanceof ImportFileError) return error.kind;
    throw error;
  }
};

const detailsOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ImportFileError) return error.details.map((d) => d.message).join(" | ");
  }
  return "";
};

describe("CSV seccionado (O-69)", () => {
  it("la plantilla descargada se lee entera: siete hojas con su fila de ejemplo", () => {
    const parsed = parseImportFile(Buffer.from(renderImportTemplateCsv(), "utf8"));
    expect(parsed.format).toBe("csv");
    expect(parsed.sheets.map((s) => s.sheet)).toEqual([
      "people",
      "properties",
      "contracts",
      "opening_lessee",
      "opening_owner",
      "opening_deposit",
      "opening_cash",
    ]);
    expect(parsed.rowsTotal).toBe(7);
    expect(parsed.sheets[0]!.rows[0]).toMatchObject({ name: "Ana García", kind: "fisica" });
  });

  it("acepta BOM, punto y coma, saltos de linea de Windows y campos entre comillas con comas y saltos", () => {
    const rows = exampleRows();
    rows.people[0]!.name = 'Ana "la Gerente", García\nSegunda línea';
    const parsed = parseImportFile(
      buildCsv({ people: rows.people }, { delimiter: ";", bom: true }),
    );
    expect(parsed.sheets[0]!.rows[0]!.name).toBe('Ana "la Gerente", García\nSegunda línea');
    const unix = parseImportFile(buildCsv({ people: rows.people }, { eol: "\n" }));
    expect(unix.rowsTotal).toBe(1);
  });

  it("un `=`, `+`, `-` o `@` inicial llega como TEXTO (L20-18): no se interpreta ni se recorta", () => {
    const rows = exampleRows();
    rows.contracts[0]!.baseRentAmount = "=1+1";
    rows.people[0]!.name = "@SUM(A1)";
    rows.people[0]!.address = "-2+3";
    const parsed = parseImportFile(buildCsv({ people: rows.people, contracts: rows.contracts }));
    expect(parsed.sheets[0]!.rows[0]).toMatchObject({ name: "@SUM(A1)", address: "-2+3" });
    expect(parsed.sheets[1]!.rows[0]).toMatchObject({ baseRentAmount: "=1+1" });
  });

  it("las filas vacias no cuentan y las columnas opcionales pueden faltar", () => {
    const text =
      "#hoja,saldos_propietarios\r\n" +
      "propietario_tipo_documento,propietario_documento,moneda,monto\r\n" +
      "dni,20123456,ARS,100\r\n" +
      ",,,\r\n" +
      "\r\n";
    const parsed = parseImportFile(rawCsv(text));
    expect(parsed.rowsTotal).toBe(1);
  });

  it("rechaza (422) lo que no es la plantilla: sin marca de hoja, hoja desconocida, hoja repetida, columnas de mas o de menos", () => {
    expect(kindOf(() => parseImportFile(rawCsv("nombre,tipo_persona\r\nAna,fisica\r\n")))).toBe(
      "invalid",
    );
    expect(kindOf(() => parseImportFile(rawCsv("#hoja,otra\r\na,b\r\n1,2\r\n")))).toBe("invalid");
    const rows = exampleRows();
    const twice = Buffer.concat([
      buildCsv({ people: rows.people }),
      buildCsv({ people: rows.people }),
    ]);
    expect(kindOf(() => parseImportFile(twice))).toBe("invalid");
    expect(
      kindOf(() =>
        parseImportFile(rawCsv("#hoja,personas\r\nnombre,tipo_persona\r\nAna,fisica\r\n")),
      ),
    ).toBe("invalid");
    expect(
      detailsOf(() =>
        parseImportFile(rawCsv("#hoja,personas\r\nnombre,tipo_persona\r\nAna,fisica\r\n")),
      ),
    ).toContain("Faltan las columnas");
    const header = buildCsv({ people: rows.people }).toString("utf8").split("\r\n")[1]!;
    expect(
      detailsOf(() =>
        parseImportFile(rawCsv(`#hoja,personas\r\n${header},columna_inventada\r\nx\r\n`)),
      ),
    ).toContain("no son de la plantilla");
  });

  it("no repite en el error lo que escribio la persona (encabezados ni celdas)", () => {
    const typed = "columna_escrita_por_la_persona";
    const message = detailsOf(() =>
      parseImportFile(rawCsv(`#hoja,personas\r\nnombre,${typed}\r\nAna,fisica\r\n`)),
    );
    expect(message).not.toContain(typed);
  });

  it("una fila con mas celdas que su encabezado se rechaza (coma sin entrecomillar)", () => {
    const rows = exampleRows();
    const valid = buildCsv({ people: rows.people }).toString("utf8");
    const broken = valid.replace("Ana García", "García, Ana");
    expect(kindOf(() => parseImportFile(rawCsv(broken)))).toBe("invalid");
  });

  it("rechaza texto entre comillas sin cerrar, bytes que no son UTF-8 y bytes nulos", () => {
    expect(kindOf(() => parseImportFile(rawCsv('#hoja,personas\r\nnombre\r\n"abierta\r\n')))).toBe(
      "invalid",
    );
    const latin1 = Buffer.concat([
      Buffer.from("#hoja,personas\r\nnombre,tipo_persona\r\nJos", "utf8"),
      Buffer.from([0xe9]),
      Buffer.from(",fisica\r\n"),
    ]);
    expect(kindOf(() => parseImportFile(latin1))).toBe("invalid");
    const nul = Buffer.concat([
      Buffer.alloc(9000, 0x20),
      Buffer.from([0]),
      Buffer.from("#hoja,personas\r\n"),
    ]);
    expect(kindOf(() => parseImportFile(nul))).toBe("invalid");
  });

  it("rechaza un archivo vacio, un PDF y un ejecutable aunque se llamen .csv", () => {
    expect(kindOf(() => parseImportFile(Buffer.alloc(0)))).toBe("invalid");
    expect(kindOf(() => parseImportFile(Buffer.from("%PDF-1.7\n\u0000\u0000")))).toBe("invalid");
    expect(
      kindOf(() => parseImportFile(Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100)]))),
    ).toBe("invalid");
  });

  it("un CSV con encabezados y sin filas de datos es invalido", () => {
    expect(kindOf(() => parseImportFile(buildCsv({ people: [] })))).toBe("invalid");
  });

  it("L20-01 · mas de 5.000 filas -> too_large; exactamente 5.000 se leen", () => {
    const row = exampleRows().opening_cash[0]!;
    const rows = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => ({ ...row, name: `Caja ${i}` }));
    expect(parseImportFile(buildCsv({ opening_cash: rows })).rowsTotal).toBe(MAX_IMPORT_ROWS);
    const over = [...rows, { ...row, name: "Una mas" }];
    expect(kindOf(() => parseImportFile(buildCsv({ opening_cash: over })))).toBe("too_large");
  });

  it("las filas se cuentan entre todas las hojas", () => {
    const person = exampleRows().people[0]!;
    const owner = exampleRows().opening_owner[0]!;
    const half = MAX_IMPORT_ROWS / 2 + 1;
    const rows = {
      people: Array.from({ length: half }, (_, i) => ({ ...person, documentNumber: `${i}` })),
      opening_owner: Array.from({ length: half }, () => ({ ...owner })),
    };
    expect(kindOf(() => parseImportFile(buildCsv(rows)))).toBe("too_large");
  });

  it("readCsvRecords respeta comillas dobles escapadas", () => {
    expect(readCsvRecords('#hoja,x\r\n"a ""b"" c",d\r\n')).toEqual([
      ["#hoja", "x"],
      ['a "b" c', "d"],
    ]);
  });
});

describe("`.xlsx` sin formulas (SEC-31)", () => {
  const rows = exampleRows();

  it("la plantilla xlsx descargable se lee igual que la plantilla CSV", () => {
    const fromXlsx = parseImportFile(renderImportTemplateXlsx());
    const fromCsv = parseImportFile(Buffer.from(renderImportTemplateCsv(), "utf8"));
    expect(fromXlsx.format).toBe("xlsx");
    expect(fromXlsx.sheets).toEqual(fromCsv.sheets);
    expect(fromXlsx.rowsTotal).toBe(7);
  });

  it("la plantilla es determinista y trae el tipo de contenido correcto", () => {
    expect(renderImportTemplateXlsx().equals(renderImportTemplateXlsx())).toBe(true);
    expect(renderImportTemplate("xlsx").contentType).toContain("spreadsheetml.sheet");
    expect(renderImportTemplate("csv").body.toString("utf8").startsWith("﻿#hoja")).toBe(true);
  });

  it("lee celdas de texto, de texto compartido y numeros como texto (sin pasar por float)", () => {
    const file = buildXlsx(
      [
        {
          name: "saldos_propietarios",
          rows: [
            ["propietario_tipo_documento", "propietario_documento", "moneda", "monto"],
            [{ shared: 0 }, { num: "20123456" }, "ARS", { num: "1500.5" }],
            ["dni", "30111222", "USD", { num: "0.30000000000000004" }],
          ],
        },
      ],
      { sharedStrings: ["dni"] },
    );
    const parsed = parseImportFile(file);
    expect(parsed.sheets[0]!.rows).toEqual([
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: "20123456",
        currency: "ARS",
        amount: "1500.5",
      },
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: "30111222",
        currency: "USD",
        amount: "0.30000000000000004",
      },
    ]);
  });

  it("las celdas de fecha salen como AAAA-MM-DD y las de porcentaje como el numero que se ve", () => {
    const date = excelSerialToDay(46_054, false);
    expect(date).toBe("2026-02-01");
    const file = buildXlsx(
      [
        {
          name: "saldos_inquilinos",
          rows: [
            ["contrato", "periodo", "vencimiento", "monto"],
            ["CTR-001", { num: "46023", style: 1 }, { num: "46054", style: 3 }, { num: "500000" }],
          ],
        },
        {
          name: "contratos",
          rows: [
            ["codigo", "inmueble", "inquilino_tipo_documento", "inquilino_documento", "regimen"],
            ["CTR-001", "INM-001", "dni", "1", "ley_27551"],
          ],
        },
      ],
      { stylesXml: TEST_STYLES_XML },
    );
    // La hoja de contratos no trae todas las columnas obligatorias -> invalido; probamos aparte la de saldos.
    expect(kindOf(() => parseImportFile(file))).toBe("invalid");
    const onlyBalances = buildXlsx(
      [
        {
          name: "saldos_inquilinos",
          rows: [
            ["contrato", "periodo", "vencimiento", "monto"],
            ["CTR-001", { num: "46023", style: 1 }, { num: "46054", style: 3 }, { num: "500000" }],
          ],
        },
      ],
      { stylesXml: TEST_STYLES_XML },
    );
    expect(parseImportFile(onlyBalances).sheets[0]!.rows[0]).toMatchObject({
      periodMonth: "2026-01-01",
      dueDate: "2026-02-01",
      amount: "500000",
    });
    const percent = buildXlsx(
      [
        {
          name: "saldos_inquilinos",
          rows: [
            ["contrato", "periodo", "vencimiento", "monto"],
            ["CTR-001", "2026-01", "2026-02-01", { num: "0.5", style: 2 }],
          ],
        },
      ],
      { stylesXml: TEST_STYLES_XML },
    );
    expect(parseImportFile(percent).sheets[0]!.rows[0]!.amount).toBe("50");
  });

  it("el calendario de 1904 y los numeros de serie que no son fechas", () => {
    expect(excelSerialToDay(0, true)).toBe("1904-01-01");
    expect(excelSerialToDay(59, false)).toBeNull();
    expect(excelSerialToDay(Number.NaN, false)).toBeNull();
    expect(excelSerialToDay(2_000_000, false)).toBeNull();
    expect(excelSerialToDay(61, false)).toBe("1900-03-01");
  });

  it("corre dos lugares el decimal sin float", () => {
    expect(shiftDecimalTwo("0.5")).toBe("50");
    expect(shiftDecimalTwo("0.001")).toBe("0.1");
    expect(shiftDecimalTwo("1")).toBe("100");
    expect(shiftDecimalTwo("0.3333")).toBe("33.33");
    expect(shiftDecimalTwo("1.5E-3")).toBeNull();
    expect(shiftDecimalTwo("abc")).toBeNull();
  });

  it("celdas de error y booleanas se leen como texto que ninguna columna acepta", () => {
    const file = buildXlsx([
      {
        name: "depositos",
        rows: [
          ["contrato", "monto"],
          ["CTR-001", { error: "#DIV/0!" }],
        ],
      },
    ]);
    expect(parseImportFile(file).sheets[0]!.rows[0]!.amount).toBe("#ERROR");
  });

  it("L20-03 · rechaza un libro con formulas (normales, compartidas, de matriz) sin evaluarlas", () => {
    const plain = buildXlsx([
      {
        name: "depositos",
        rows: [
          ["contrato", "monto"],
          ["CTR-001", { formula: "SUM(1,2)", value: "3" }],
        ],
      },
    ]);
    expect(kindOf(() => parseImportFile(plain))).toBe("invalid");
    expect(detailsOf(() => parseImportFile(plain))).toContain("fórmulas");
    const shared = buildXlsx([
      {
        name: "depositos",
        xml:
          `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
          `<row r="1"><c r="A1" t="inlineStr"><is><t>contrato</t></is></c><c r="B1" t="inlineStr"><is><t>monto</t></is></c></row>` +
          `<row r="2"><c r="A2" t="inlineStr"><is><t>X</t></is></c><c r="B2"><f t="shared" ref="B2:B3" si="0">1+1</f><v>2</v></c></row>` +
          `</sheetData></worksheet>`,
      },
    ]);
    expect(kindOf(() => parseImportFile(shared))).toBe("invalid");
    const prefixed = buildXlsx([
      {
        name: "depositos",
        xml:
          `<?xml version="1.0"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>` +
          `<x:row r="1"><x:c r="A1"><x:f t="array" ref="A1">CMD|' /C calc'!A0</x:f><x:v>0</x:v></x:c></x:row>` +
          `</x:sheetData></x:worksheet>`,
      },
    ]);
    expect(kindOf(() => parseImportFile(prefixed))).toBe("invalid");
  });

  it("una formula que solo ESTA ESCRITA como texto (comienza con =) no es una formula: se lee como texto", () => {
    const file = buildXlsx([
      {
        name: "depositos",
        rows: [
          ["contrato", "monto"],
          ['=HYPERLINK("http://x")', "@SUM(1)"],
          ["<f>no es un tag</f>", "1"],
        ],
      },
    ]);
    const parsed = parseImportFile(file);
    expect(parsed.sheets[0]!.rows[0]).toEqual({
      contractRef: '=HYPERLINK("http://x")',
      amount: "@SUM(1)",
    });
    expect(parsed.sheets[0]!.rows[1]!.contractRef).toBe("<f>no es un tag</f>");
  });

  it("L20-03 · rechaza macros, controles, objetos incrustados y libros vinculados", () => {
    const base = [
      { name: "depositos", rows: [["contrato", "monto"] as const, ["X", "1"] as const] },
    ];
    const sheets = base.map((s) => ({ name: s.name, rows: s.rows.map((r) => [...r]) }));
    const parts: Record<string, Record<string, string>> = {
      vba: { "xl/vbaProject.bin": "binario" },
      externalLinks: { "xl/externalLinks/externalLink1.xml": "<externalLink/>" },
      macroSheet: { "xl/macrosheets/sheet1.xml": "<macrosheet/>" },
      activeX: { "xl/activeX/activeX1.xml": "<ocx/>" },
      embedded: { "xl/embeddings/oleObject1.bin": "ole" },
    };
    for (const [label, extra] of Object.entries(parts)) {
      expect(
        kindOf(() => parseImportFile(buildXlsx(sheets, { parts: extra }))),
        label,
      ).toBe("invalid");
    }
    expect(
      kindOf(() =>
        parseImportFile(
          buildXlsx(sheets, {
            contentTypesExtra: `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/>`,
          }),
        ),
      ),
    ).toBe("invalid");
    expect(
      kindOf(() =>
        parseImportFile(
          buildXlsx(sheets, {
            workbookExtra: `<externalReferences><externalReference r:id="rId9"/></externalReferences>`,
          }),
        ),
      ),
    ).toBe("invalid");
    expect(
      kindOf(() => parseImportFile(buildXlsx(sheets, { sheetRelExtra: ` TargetMode="External"` }))),
    ).toBe("invalid");
  });

  it("rechaza un XML con DOCTYPE o entidades propias (expansion de entidades)", () => {
    const bomb =
      `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>&lol2;</t></is></c></row></sheetData></worksheet>`;
    expect(kindOf(() => parseImportFile(buildXlsx([{ name: "depositos", xml: bomb }])))).toBe(
      "invalid",
    );
  });

  it("rechaza una hoja que no es de la plantilla, una repetida y un libro sin hojas", () => {
    expect(
      kindOf(() => parseImportFile(buildXlsx([{ name: "Hoja1", rows: [["contrato", "monto"]] }]))),
    ).toBe("invalid");
    expect(
      kindOf(() =>
        parseImportFile(
          buildXlsx([
            { name: "depositos", rows: [["contrato", "monto"]] },
            { name: "Depositos", rows: [["contrato", "monto"]] },
          ]),
        ),
      ),
    ).toBe("invalid");
    expect(kindOf(() => parseImportFile(buildXlsx([])))).toBe("invalid");
  });

  it("rechaza columnas que faltan o sobran", () => {
    const missing = buildXlsx([{ name: "depositos", rows: [["contrato"], ["X"]] }]);
    expect(detailsOf(() => parseImportFile(missing))).toContain("Faltan las columnas: monto");
    const extra = buildXlsx([
      {
        name: "depositos",
        rows: [
          ["contrato", "monto", "otra"],
          ["X", "1", "2"],
        ],
      },
    ]);
    expect(kindOf(() => parseImportFile(extra))).toBe("invalid");
  });

  it("L20-01 · mas de 5.000 filas -> too_large; exactamente 5.000 se leen", () => {
    const body = (n: number) =>
      buildXlsx([
        {
          name: "depositos",
          rows: [
            ["contrato", "monto"],
            ...Array.from({ length: n }, (_, i): string[] => [`C${i}`, "1"]),
          ],
        },
      ]);
    expect(parseImportFile(body(MAX_IMPORT_ROWS)).rowsTotal).toBe(MAX_IMPORT_ROWS);
    expect(kindOf(() => parseImportFile(body(MAX_IMPORT_ROWS + 1)))).toBe("too_large");
  });

  it("una hoja con decenas de miles de elementos <row> vacios se corta sin parsearla", () => {
    const empties = Array.from({ length: 20_001 }, (_, i) => `<row r="${i + 1}"/>`).join("");
    const xml = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${empties}</sheetData></worksheet>`;
    expect(kindOf(() => parseImportFile(buildXlsx([{ name: "depositos", xml }])))).toBe(
      "too_large",
    );
  });

  describe("zip bomb y zips mentirosos", () => {
    const good = buildXlsxFromRows({ opening_deposit: rows.opening_deposit });
    const sheetPart = "xl/worksheets/sheet1.xml";

    it("el libro bueno se lee", () => {
      expect(parseImportFile(good).rowsTotal).toBe(1);
    });

    it("una parte que se expande a mas del tope (declarado) se rechaza sin descomprimirla", () => {
      const huge = new Uint8Array(40 * 1024 * 1024); // 40 MB de ceros: pesa unos KB comprimido
      const zip = Buffer.from(
        zipSync({
          ...unzipAll(good),
          [sheetPart]: huge,
        }),
      );
      expect(zip.length).toBeLessThan(200_000);
      expect(kindOf(() => parseImportFile(zip))).toBe("invalid");
    });

    it("varias partes que suman mas que el presupuesto se rechazan", () => {
      // Cada parte entra sola en el tope por parte (4 MB); entre las tres pasan el total de 10 MB.
      const chunk = new Uint8Array(3_900_000).fill(32);
      const zip = Buffer.from(
        zipSync({
          ...unzipAll(good),
          "xl/sharedStrings.xml": chunk,
          "xl/styles.xml": chunk,
          [sheetPart]: chunk,
        }),
      );
      expect(kindOf(() => parseImportFile(zip))).toBe("invalid");
    });

    it("una parte que DECLARA menos de lo que se expande se rechaza (no se lee truncada)", () => {
      const filler = `<!-- ${"x".repeat(3_000_000)} -->`;
      const files = unzipAll(good);
      const original = new TextDecoder().decode(files[sheetPart]!);
      files[sheetPart] = strToU8(original.replace("<sheetData>", `${filler}<sheetData>`));
      const zip = Buffer.from(zipSync(files));
      expect(kindOf(() => parseImportFile(zip))).toBeNull(); // sin mentir, se lee
      expect(kindOf(() => parseImportFile(patchDeclaredSize(zip, sheetPart, 10_000)))).toBe(
        "invalid",
      );
    });

    it("una parte que declara MAS de lo real (tamano inflado para reservar memoria) se rechaza", () => {
      expect(
        kindOf(() => parseImportFile(patchDeclaredSize(good, sheetPart, 11 * 1024 * 1024))),
      ).toBe("invalid");
    });

    it("un CRC-32 que no coincide, una parte cifrada y un zip truncado se rechazan", () => {
      expect(kindOf(() => parseImportFile(patchDeclaredCrc(good, sheetPart, 1)))).toBe("invalid");
      expect(kindOf(() => parseImportFile(patchEncrypted(good, sheetPart)))).toBe("invalid");
      expect(kindOf(() => parseImportFile(good.subarray(0, good.length - 30)))).toBe("invalid");
      expect(kindOf(() => parseImportFile(good.subarray(0, 100)))).toBe("invalid");
    });

    it("un zip con la misma parte dos veces se rechaza", () => {
      const twice = buildXlsxFromRows(
        { opening_deposit: rows.opening_deposit },
        { parts: { "xl/aaaa.xml": "<a/>", "xl/bbbb.xml": "<b/>" } },
      );
      expect(parseImportFile(twice).rowsTotal).toBe(1);
      const renamed = Buffer.from(twice);
      let at = renamed.indexOf("xl/bbbb.xml");
      while (at >= 0) {
        renamed.write("xl/aaaa.xml", at);
        at = renamed.indexOf("xl/bbbb.xml", at + 1);
      }
      expect(kindOf(() => parseImportFile(renamed))).toBe("invalid");
    });

    it("crc32 coincide con el valor de referencia", () => {
      expect(crc32(strToU8("123456789"))).toBe(0xcbf43926);
    });
  });

  // GM6-11 M1: topes de elementos ANTES de parsear (un `.xlsx` de pocos KB no puede hacer armar cientos de MB de objetos).
  describe("topes de celdas, strings y etiquetas", () => {
    const people = IMPORT_TEMPLATE.people.title;
    const sheetOf = (inner: string): string =>
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${inner}</sheetData></worksheet>`;
    const build = (xml: string, options: Parameters<typeof buildXlsx>[1] = {}): Buffer =>
      buildXlsx([{ name: people, xml }], options);

    it("los topes salen de los limites de la plantilla y de shared", () => {
      const widest = Math.max(
        ...IMPORT_SHEETS.map((sheet) => IMPORT_TEMPLATE[sheet].columns.length),
      );
      expect(MAX_CELL_ELEMENTS).toBe((MAX_IMPORT_ROWS + 100) * (widest + 5));
      expect(MAX_SHARED_STRINGS).toBe((MAX_IMPORT_ROWS + 100) * widest);
    });

    it("muchas celdas vacias (mas que cualquier planilla legitima) se rechazan con 413", () => {
      const cells = "<c/>".repeat(MAX_CELL_ELEMENTS + 1);
      expect(kindOf(() => parseImportFile(build(sheetOf(`<row r="1">${cells}</row>`))))).toBe(
        "too_large",
      );
    });

    it("el tope cuenta tambien las celdas con prefijo de espacio de nombres", () => {
      const cells = "<x:c/>".repeat(MAX_CELL_ELEMENTS + 1);
      expect(kindOf(() => parseImportFile(build(sheetOf(`<x:row r="1">${cells}</x:row>`))))).toBe(
        "too_large",
      );
    });

    it("el tope de celdas es del libro entero, no de cada hoja", () => {
      const half = "<c/>".repeat(Math.floor(MAX_CELL_ELEMENTS / 2) + 1);
      const xml = sheetOf(`<row r="1">${half}</row>`);
      const file = buildXlsx([
        { name: IMPORT_TEMPLATE.people.title, xml },
        { name: IMPORT_TEMPLATE.properties.title, xml },
      ]);
      expect(kindOf(() => parseImportFile(file))).toBe("too_large");
    });

    it("muchos strings compartidos se rechazan con 413", () => {
      const sst = `<sst xmlns="x">${"<si/>".repeat(MAX_SHARED_STRINGS + 1)}</sst>`;
      expect(
        kindOf(() =>
          parseImportFile(build(sheetOf(""), { parts: { "xl/sharedStrings.xml": sst } })),
        ),
      ).toBe("too_large");
      const prefixed = `<x:sst xmlns:x="x">${"<x:si/>".repeat(MAX_SHARED_STRINGS + 1)}</x:sst>`;
      expect(
        kindOf(() =>
          parseImportFile(build(sheetOf(""), { parts: { "xl/sharedStrings.xml": prefixed } })),
        ),
      ).toBe("too_large");
    });

    it("muchos strings en linea se rechazan con 413", () => {
      const cell = '<c t="inlineStr"><is/></c>';
      const cells = cell.repeat(MAX_CELL_ELEMENTS + 1);
      expect(kindOf(() => parseImportFile(build(sheetOf(`<row r="1">${cells}</row>`))))).toBe(
        "too_large",
      );
    });

    it("una hoja de etiquetas desconocidas repetidas se rechaza con 413", () => {
      expect(kindOf(() => parseImportFile(build(sheetOf("<x/>".repeat(450_000)))))).toBe(
        "too_large",
      );
    });

    it("una hoja de mas de 4 MB descomprimidos se rechaza sin descomprimirla", () => {
      const filler = `<!-- ${"x".repeat(4 * 1024 * 1024)} -->`;
      expect(kindOf(() => parseImportFile(build(sheetOf(filler))))).toBe("invalid");
    });

    it("la planilla legitima maxima (5.000 filas x las 19 columnas de la hoja mas ancha) sigue entrando", () => {
      const spec = IMPORT_TEMPLATE.contracts;
      const data = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) =>
        Object.fromEntries(spec.columns.map((c, j) => [c.key, `valor ${i}-${j}`])),
      );
      const shared: string[] = [];
      const grid = sheetCells("contracts", data).map((row) =>
        row.map((value) => {
          shared.push(String(value));
          return { shared: shared.length - 1 };
        }),
      );
      const file = buildXlsx([{ name: spec.title, xml: worksheetXml(grid) }], {
        sharedStrings: shared,
      });
      // Las filas de datos no pasan la validacion de contenido (no es el caso): se lee la hoja, que es lo que topan los limites.
      expect(file.length).toBeLessThan(MAX_IMPORT_BYTES);
      const parsed = parseImportFile(file);
      expect(parsed.rowsTotal).toBe(MAX_IMPORT_ROWS);
      expect(parsed.sheets[0]!.rows).toHaveLength(MAX_IMPORT_ROWS);
    }, 60_000);
  });

  it("un `.xlsx` con la extension de CSV (y al reves) se lee por sus bytes", () => {
    // El formato lo decide el contenido: no hay camino por extension.
    expect(
      parseImportFile(buildXlsxFromRows({ opening_deposit: rows.opening_deposit })).format,
    ).toBe("xlsx");
    expect(parseImportFile(buildCsv({ opening_deposit: rows.opening_deposit })).format).toBe("csv");
  });

  it("sheetCells y worksheetXml arman la hoja de la plantilla", () => {
    expect(sheetCells("opening_deposit", rows.opening_deposit)[0]).toEqual(["contrato", "monto"]);
    expect(worksheetXml([["a"]])).toContain("<sheetData>");
  });
});

/** Todas las partes de un `.xlsx` ya armado, descomprimidas. */
function unzipAll(zip: Buffer): Record<string, Uint8Array> {
  // Se usa el lector del propio modulo: es lo que se prueba, pero la lectura de un libro valido ya esta cubierta arriba.
  const out: Record<string, Uint8Array> = {};
  const entries = readZipEntries(zip);
  for (const entry of entries) {
    out[entry.name] = readEntry(zip, entry);
  }
  return out;
}

function readEntry(zip: Buffer, entry: ZipEntry): Uint8Array {
  return readZipEntry(zip, entry, newZipBudget());
}
