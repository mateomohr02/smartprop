import {
  bigIntToAmount,
  SettlementIssuedContentSchema,
  type ManagementCurrency,
} from "@smartprop/shared";
import {
  neutralizeVisitorText,
  renderEmailHtml,
  SMARTPROP_EMAIL_THEME,
  type EmailTheme,
} from "../../../integrations/email/index.js";
import type { BuiltEmail } from "../email-content.js";
import { formatLocalDay, formatMoney } from "./format.js";

/**
 * Contenido del email de una liquidacion emitida al propietario (`settlement_issued`, L18-10). En espanol, texto plano y HTML con el
 * tema de la inmobiliaria. Lleva SOLO el numero, la fecha de corte y el neto de ESA liquidacion (el detalle va en el PDF adjunto):
 * nunca honorarios, nombres ni importes de otros propietarios. El nombre del propietario pasa por `neutralizeVisitorText`; el asunto
 * no lleva texto libre.
 */

const MAX_NAME = 80;

export interface SettlementIssuedInput {
  /** Nombre de la inmobiliaria (el del remitente). */
  brand: string;
  ownerName: string | null;
  number: number;
  currency: ManagementCurrency;
  /** Dia local `YYYY-MM-DD`. */
  cutoffDate: string;
  /** Con signo (unidad minima). */
  netAmount: bigint;
  /** Nombre del adjunto (`liquidacion-17.pdf`). */
  pdfFileName: string;
  theme?: EmailTheme;
}

export function buildSettlementIssuedEmail(input: SettlementIssuedInput): BuiltEmail {
  // El contrato compartido valida los datos del aviso antes de armar nada.
  const content = SettlementIssuedContentSchema.parse({
    number: input.number,
    currency: input.currency,
    cutoffDate: input.cutoffDate,
    netAmount: bigIntToAmount(input.netAmount),
    pdfFileName: input.pdfFileName,
  });
  const name = input.ownerName ? neutralizeVisitorText(input.ownerName, { max: MAX_NAME }) : "";
  const hello = name ? `Hola, ${name}:` : "Hola:";
  const brand = neutralizeVisitorText(input.brand, { max: MAX_NAME });
  const subject = `Liquidación N° ${content.number}`;
  const cutoff = formatLocalDay(content.cutoffDate);
  const intro = `${brand} te envía la liquidación N° ${content.number}, con corte al ${cutoff}. El detalle está en el PDF adjunto.`;
  const rows = [
    { label: "Liquidación", value: `N° ${content.number}` },
    { label: "Fecha de corte", value: cutoff },
    {
      label: content.netAmount > 0 ? "Neto a transferir" : "Neto",
      value: formatMoney(BigInt(content.netAmount), content.currency),
    },
  ];
  const noTransfer =
    content.netAmount > 0
      ? null
      : "Esta liquidación no genera una transferencia: el resultado se aplica en la próxima.";
  const closing = "Si tenés dudas, respondé este email o comunicate con la inmobiliaria.";

  return {
    subject,
    text: [
      hello,
      "",
      intro,
      "",
      ...rows.map((row) => `${row.label}: ${row.value}`),
      ...(noTransfer ? ["", noTransfer] : []),
      "",
      `Adjunto: ${content.pdfFileName}`,
      "",
      closing,
      "",
      brand,
    ].join("\n"),
    html: renderEmailHtml({
      theme: input.theme ?? SMARTPROP_EMAIL_THEME,
      title: subject,
      heading: subject,
      preheader: intro,
      blocks: [
        { kind: "paragraph", text: hello },
        { kind: "paragraph", text: intro },
        { kind: "fields", rows },
        ...(noTransfer ? [{ kind: "note" as const, text: noTransfer }] : []),
        { kind: "note", text: closing },
      ],
      footerNote: "Este aviso es automático.",
    }),
  };
}
