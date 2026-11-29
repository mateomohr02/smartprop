import {
  SETTLEMENT_PDF_LEGEND,
  SETTLEMENT_VOID_MARK,
  settlementLabel,
  type ManagementCurrency,
  type SettlementLineKind,
} from "@smartprop/shared";
import type { Content } from "pdfmake";
import { PDF_FONT_FAMILY, renderDocument, type PdfDocumentDefinition } from "./pdf-engine.js";
import { formatAmount, formatDay, formatPeriod } from "./pdf-format.js";

/**
 * PDF de la liquidacion a un propietario (L18-09, L18-27). Funcion PURA: recibe todo ya resuelto (nombres, direcciones, importes
 * con signo) y devuelve el PDF; no lee la base ni la red. Es un documento de uso interno: el pie dice que no es un comprobante
 * fiscal. Lleva honorarios y gastos porque es EL documento del propietario (a diferencia del recibo del inquilino).
 *
 * Los importes son enteros en la unidad minima, con el signo con que suman al neto. Una liquidacion con muchas lineas ocupa varias
 * paginas (tablas de pdfmake con salto automatico); el pie va en todas.
 */

/** Rotulo de cada tipo de linea (la columna «Concepto»). */
export const SETTLEMENT_LINE_KIND_LABELS: Record<SettlementLineKind, string> = {
  collection: "Cobro",
  late_fee: "Punitorios",
  fee: "Honorarios",
  expense: "Gasto",
  carryover: "Arrastre",
  reversal: "Reversa de cobro",
};

export interface SettlementPdfLine {
  kind: SettlementLineKind;
  /** Primer dia del mes de la cuota a la que corresponde, si lo hay (`AAAA-MM-01`). */
  periodMonth: string | null;
  /** Numero del contrato, si la linea lo tiene. */
  contractNumber: number | null;
  /** Detalle propio de la linea: la descripcion del gasto o el numero de la liquidacion que se arrastra. */
  detail: string | null;
  /** Centavos, CON signo. */
  amount: number;
}

/** Lineas de un mismo inmueble (`propertyAddress` nulo: el arrastre) con su subtotal con signo. */
export interface SettlementPdfGroup {
  propertyAddress: string | null;
  lines: readonly SettlementPdfLine[];
  subtotal: number;
}

export interface SettlementPdfTotals {
  grossAmount: number;
  lateFeeAmount: number;
  /** Honorarios retenidos (positivo). */
  feeAmount: number;
  /** Gastos (positivo). */
  expenseAmount: number;
  /** Arrastre (cero o negativo). */
  carryoverAmount: number;
  netAmount: number;
}

export interface SettlementPdfData {
  /** Nombre de la inmobiliaria (`legalName` o, si no hay, el slug) y su CUIT, si lo cargo. */
  agencyName: string;
  agencyCuit: string | null;
  number: number;
  /** Dia de emision (`AAAA-MM-DD`, en la zona del tenant). */
  issuedOn: string;
  /** Instante de creacion del DOCUMENTO (UTC, ISO), tomado de los datos y no del reloj: mismo dato, mismo PDF. */
  documentCreatedAt: string;
  /** Liquidacion anulada: el PDF lleva la marca «ANULADA». `voidedOn` es el dia de la anulacion en la zona del tenant. */
  voided: boolean;
  voidedOn: string | null;
  ownerName: string;
  currency: ManagementCurrency;
  cutoffDate: string;
  groups: readonly SettlementPdfGroup[];
  totals: SettlementPdfTotals;
}

const MUTED = "#555555";
const VOID_COLOR = "#B00020";

function detailRow(label: string, value: string): Content[] {
  return [
    { text: label, color: MUTED, margin: [0, 2, 0, 2] },
    { text: value, margin: [0, 2, 0, 2] },
  ];
}

function conceptOf(line: SettlementPdfLine): string {
  const base = SETTLEMENT_LINE_KIND_LABELS[line.kind];
  if (line.kind === "expense" && line.detail) return `${base}: ${line.detail}`;
  if (line.kind === "carryover" && line.detail) return `${base} de ${line.detail}`;
  return line.contractNumber === null ? base : `${base} · contrato ${String(line.contractNumber)}`;
}

export function buildSettlementDefinition(data: SettlementPdfData): PdfDocumentDefinition {
  const label = settlementLabel(data.number);
  const money = (amount: number): string => formatAmount(amount, data.currency);

  const header: Content = {
    columns: [
      {
        width: "*",
        stack: [
          { text: data.agencyName, style: "agency" },
          ...(data.agencyCuit ? [{ text: `CUIT ${data.agencyCuit}`, color: MUTED }] : []),
        ],
      },
      {
        width: "auto",
        alignment: "right",
        stack: [
          { text: "LIQUIDACIÓN", style: "title" },
          { text: label, bold: true, fontSize: 12 },
          { text: `Fecha de emisión: ${formatDay(data.issuedOn)}`, color: MUTED },
        ],
      },
    ],
    columnGap: 16,
  };

  const voidBanner: Content[] = data.voided
    ? [
        {
          text: SETTLEMENT_VOID_MARK,
          bold: true,
          fontSize: 20,
          color: VOID_COLOR,
          alignment: "center",
          margin: [0, 14, 0, 0],
        },
        {
          text: data.voidedOn
            ? `Liquidación anulada el ${formatDay(data.voidedOn)}. El número no se reutiliza.`
            : "Liquidación anulada. El número no se reutiliza.",
          color: VOID_COLOR,
          alignment: "center",
        },
      ]
    : [];

  const details: Content = {
    margin: [0, 18, 0, 0],
    layout: "noBorders",
    table: {
      widths: [130, "*"],
      body: [
        detailRow("Propietario", data.ownerName),
        detailRow("Moneda", data.currency),
        detailRow("Cobros y gastos hasta", formatDay(data.cutoffDate)),
      ],
    },
  };

  const groups: Content[] = data.groups.map((group) => ({
    margin: [0, 16, 0, 0],
    unbreakable: false,
    stack: [
      { text: group.propertyAddress ?? "Otros conceptos", bold: true, margin: [0, 0, 0, 4] },
      {
        layout: "lightHorizontalLines",
        table: {
          headerRows: 1,
          widths: ["*", 90, 100],
          body: [
            [
              { text: "Concepto", bold: true },
              { text: "Período", bold: true },
              { text: "Importe", bold: true, alignment: "right" },
            ],
            ...group.lines.map((line) => [
              conceptOf(line),
              line.periodMonth ? formatPeriod(line.periodMonth) : "",
              { text: money(line.amount), alignment: "right" as const },
            ]),
          ],
        },
      },
      {
        text: `Subtotal: ${money(group.subtotal)}`,
        alignment: "right",
        color: MUTED,
        margin: [0, 4, 0, 0],
      },
    ],
  }));

  const t = data.totals;
  const totals: Content = {
    margin: [0, 18, 0, 0],
    alignment: "right",
    stack: [
      { text: `Cobrado: ${money(t.grossAmount)}` },
      { text: `Punitorios: ${money(t.lateFeeAmount)}` },
      { text: `Honorarios de administración: ${money(-t.feeAmount)}` },
      { text: `Gastos: ${money(-t.expenseAmount)}` },
      { text: `Arrastre de liquidaciones anteriores: ${money(t.carryoverAmount)}` },
      {
        text: `${t.netAmount > 0 ? "Neto a transferir" : "Neto"}: ${money(t.netAmount)}`,
        bold: true,
        fontSize: 13,
        margin: [0, 4, 0, 0],
      },
      ...(t.netAmount <= 0
        ? [
            {
              text: "No hay transferencia: el resultado negativo se arrastra a la próxima liquidación.",
              color: MUTED,
              fontSize: 9,
            } satisfies Content,
          ]
        : []),
    ],
  };

  return {
    info: {
      title: `${label}${data.voided ? ` (${SETTLEMENT_VOID_MARK})` : ""}`,
      creator: "SmartProp",
      producer: "SmartProp",
      creationDate: new Date(data.documentCreatedAt),
      modDate: new Date(data.documentCreatedAt),
    },
    pageSize: "A4",
    pageMargins: [40, 40, 40, 60],
    defaultStyle: { font: PDF_FONT_FAMILY, fontSize: 10 },
    styles: {
      agency: { fontSize: 15, bold: true },
      title: { fontSize: 18, bold: true },
    },
    ...(data.voided
      ? {
          watermark: {
            text: SETTLEMENT_VOID_MARK,
            color: VOID_COLOR,
            opacity: 0.15,
            bold: true,
            fontSize: 90,
          },
        }
      : {}),
    content: [header, ...voidBanner, details, ...groups, totals],
    footer: {
      text: SETTLEMENT_PDF_LEGEND,
      alignment: "center",
      italics: true,
      color: MUTED,
      fontSize: 9,
      margin: [40, 20, 40, 0],
    },
  };
}

/** Liquidacion en PDF. Mismo dato, mismo contenido (ver `settlement.test.ts` sobre los bytes). */
export async function renderSettlement(data: SettlementPdfData): Promise<Buffer> {
  return await renderDocument(buildSettlementDefinition(data));
}
