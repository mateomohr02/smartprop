import {
  formatReceiptNumber,
  RECEIPT_LEGEND,
  RECEIPT_VOID_MARK,
  type InstallmentLineKind,
  type ManagementCurrency,
  type PaymentAllocationKind,
  type PaymentMethod,
} from "@smartprop/shared";
import type { Content } from "pdfmake";
import { PDF_FONT_FAMILY, renderDocument, type PdfDocumentDefinition } from "./pdf-engine.js";
import { formatAmount, formatDay, formatPeriod, LINE_KIND_LABELS } from "./pdf-format.js";

/**
 * PDF del recibo de un cobro (L17-23, L17-24). Funcion PURA: recibe todo ya resuelto y devuelve el PDF; no lee la base ni la red.
 *
 * El recibo es para el INQUILINO: lleva solo lo que el inquilino pago. Nunca honorarios ni partes por propietario (D48 O-46): este
 * tipo de datos ni siquiera tiene donde ponerlos.
 */

export const RECEIPT_PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Efectivo",
  bank_transfer: "Transferencia bancaria",
  check: "Cheque",
  other: "Otro",
};

export interface ReceiptPdfAllocation {
  /** Primer dia del mes de la cuota (`AAAA-MM-01`). */
  periodMonth: string;
  /** `null` en un punitorio. */
  lineKind: InstallmentLineKind | null;
  kind: PaymentAllocationKind;
  /** Centavos, positivo. */
  amount: number;
}

export interface ReceiptPdfData {
  /** Nombre de la inmobiliaria (`legalName` o, si no hay, `name`) y su CUIT, si lo cargo. */
  agencyName: string;
  agencyCuit: string | null;
  pointOfSale: number;
  number: number;
  /** Dia de emision (`AAAA-MM-DD`, en la zona del tenant). */
  issuedOn: string;
  /**
   * Instante de creacion del DOCUMENTO (UTC, ISO): va a los metadatos del PDF. Es un dato de entrada, no el reloj del sistema, para
   * que el mismo dato de el mismo contenido. Para un recibo vigente: el alta del recibo; para uno anulado: la anulacion.
   */
  documentCreatedAt: string;
  /** Si el recibo esta anulado (L17-24, L22): el PDF lleva la marca «ANULADO». `voidedOn` es el dia de la anulacion en la zona del tenant. */
  voided: boolean;
  voidedOn: string | null;
  contractNumber: number;
  propertyAddress: string;
  lesseeName: string;
  currency: ManagementCurrency;
  amount: number;
  principalAmount: number;
  lateFeeAmount: number;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  allocations: readonly ReceiptPdfAllocation[];
}

const MUTED = "#555555";
const VOID_COLOR = "#B00020";

function labelOf(allocation: ReceiptPdfAllocation): string {
  if (allocation.kind === "late_fee" || allocation.lineKind === null) return "Punitorios";
  return LINE_KIND_LABELS[allocation.lineKind];
}

function detailRow(label: string, value: string): Content[] {
  return [
    { text: label, color: MUTED, margin: [0, 2, 0, 2] },
    { text: value, margin: [0, 2, 0, 2] },
  ];
}

export function buildReceiptDefinition(data: ReceiptPdfData): PdfDocumentDefinition {
  const label = formatReceiptNumber(data.pointOfSale, data.number);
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
          { text: "RECIBO", style: "title" },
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
          text: RECEIPT_VOID_MARK,
          bold: true,
          fontSize: 20,
          color: VOID_COLOR,
          alignment: "center",
          margin: [0, 14, 0, 0],
        },
        {
          text: data.voidedOn
            ? `Recibo anulado el ${formatDay(data.voidedOn)}. El número no se reutiliza.`
            : "Recibo anulado. El número no se reutiliza.",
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
        detailRow("Recibimos de", data.lesseeName),
        detailRow("Inmueble", data.propertyAddress),
        detailRow("Contrato N.º", String(data.contractNumber)),
        detailRow("Fecha de cobro", formatDay(data.receivedOn)),
        detailRow("Medio de pago", RECEIPT_PAYMENT_METHOD_LABELS[data.method]),
        ...(data.reference ? [detailRow("Referencia", data.reference)] : []),
      ],
    },
  };

  const allocationRows = data.allocations.map((allocation) => [
    labelOf(allocation),
    formatPeriod(allocation.periodMonth),
    { text: money(allocation.amount), alignment: "right" as const },
  ]);

  const concepts: Content = {
    margin: [0, 18, 0, 0],
    layout: "lightHorizontalLines",
    table: {
      headerRows: 1,
      widths: ["*", 110, 110],
      body: [
        [
          { text: "Concepto", bold: true },
          { text: "Período", bold: true },
          { text: "Importe", bold: true, alignment: "right" },
        ],
        ...allocationRows,
      ],
    },
  };

  const totals: Content = {
    margin: [0, 12, 0, 0],
    alignment: "right",
    stack: [
      { text: `Alquiler y cargos: ${money(data.principalAmount)}` },
      { text: `Punitorios: ${money(data.lateFeeAmount)}` },
      {
        text: `Total recibido: ${money(data.amount)}`,
        bold: true,
        fontSize: 13,
        margin: [0, 4, 0, 0],
      },
    ],
  };

  return {
    info: {
      title: `Recibo ${label}${data.voided ? ` (${RECEIPT_VOID_MARK})` : ""}`,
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
            text: RECEIPT_VOID_MARK,
            color: VOID_COLOR,
            opacity: 0.15,
            bold: true,
            fontSize: 90,
          },
        }
      : {}),
    content: [header, ...voidBanner, details, concepts, totals],
    footer: {
      text: RECEIPT_LEGEND,
      alignment: "center",
      italics: true,
      color: MUTED,
      fontSize: 9,
      margin: [40, 20, 40, 0],
    },
  };
}

/** Recibo en PDF. Mismo dato, mismo contenido (ver `receipt.test.ts` sobre los bytes). */
export async function renderReceipt(data: ReceiptPdfData): Promise<Buffer> {
  return await renderDocument(buildReceiptDefinition(data));
}
