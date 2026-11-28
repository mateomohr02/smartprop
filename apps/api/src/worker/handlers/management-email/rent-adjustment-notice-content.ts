import {
  bigIntToAmount,
  RentAdjustmentNoticeContentSchema,
  type LeaseIndexType,
  type ManagementCurrency,
} from "@smartprop/shared";
import {
  neutralizeVisitorText,
  renderEmailHtml,
  SMARTPROP_EMAIL_THEME,
  type EmailTheme,
} from "../../../integrations/email/index.js";
import type { BuiltEmail } from "../email-content.js";
import { formatIndexFactor, formatMoney, formatPeriodMonth } from "./format.js";

/**
 * Contenido del aviso de ajuste al inquilino (`rent_adjustment_notice`, L16-18). En espanol, texto plano y HTML con el tema de la
 * inmobiliaria (D31). Lleva SOLO lo que el diseno permite: alquiler anterior, nuevo, desde cuando rige, el indice y el factor.
 * Nunca la direccion del inmueble, el CBU ni datos de otras personas. El nombre de la persona (suyo, escrito por la inmobiliaria)
 * pasa por `neutralizeVisitorText`; el asunto NO lleva texto libre.
 */

const MAX_NAME = 80;
const SUBJECT = "Actualización de tu alquiler";
const INDEX_LABELS: Record<Exclude<LeaseIndexType, "none">, string> = {
  icl: "ICL (Índice para Contratos de Locación)",
  ipc: "IPC (Índice de Precios al Consumidor)",
};

export interface RentAdjustmentNoticeInput {
  /** Nombre de la inmobiliaria (el del remitente). */
  brand: string;
  /** Nombre del inquilino (puede ser `null`). */
  lesseeName: string | null;
  currency: ManagementCurrency;
  previousAmount: bigint;
  newAmount: bigint;
  /** Dia 1 del mes desde el que rige. */
  effectivePeriod: string;
  /** `index` (calculado con los valores copiados) o `manual` (monto acordado). */
  source: "index" | "manual";
  indexType: LeaseIndexType;
  startIndexE6: bigint | null;
  endIndexE6: bigint | null;
  theme?: EmailTheme;
}

export function buildRentAdjustmentNoticeEmail(input: RentAdjustmentNoticeInput): BuiltEmail {
  // El contrato compartido valida los datos del aviso (moneda, montos y periodo) antes de armar nada.
  const content = RentAdjustmentNoticeContentSchema.parse({
    currency: input.currency,
    previousAmount: bigIntToAmount(input.previousAmount),
    newAmount: bigIntToAmount(input.newAmount),
    effectivePeriod: input.effectivePeriod,
  });
  const name = input.lesseeName ? neutralizeVisitorText(input.lesseeName, { max: MAX_NAME }) : "";
  const hello = name ? `Hola, ${name}:` : "Hola:";
  const brand = neutralizeVisitorText(input.brand, { max: MAX_NAME });
  const since = formatPeriodMonth(content.effectivePeriod);
  const intro = `${brand} te informa que el alquiler de tu contrato se actualiza a partir de ${since}.`;

  const rows: { label: string; value: string }[] = [
    { label: "Alquiler anterior", value: formatMoney(input.previousAmount, content.currency) },
    { label: "Alquiler nuevo", value: formatMoney(input.newAmount, content.currency) },
    { label: "Rige desde", value: since },
  ];
  const { indexType, startIndexE6, endIndexE6 } = input;
  if (input.source === "index" && indexType !== "none" && startIndexE6 && endIndexE6) {
    rows.push(
      { label: "Índice", value: INDEX_LABELS[indexType] },
      { label: "Factor de actualización", value: formatIndexFactor(startIndexE6, endIndexE6) },
    );
  } else {
    rows.push({ label: "Actualización", value: "Monto acordado con la inmobiliaria" });
  }
  const closing = "Si tenés dudas, respondé este email o comunicate con la inmobiliaria.";

  return {
    subject: SUBJECT,
    text: [
      hello,
      "",
      intro,
      "",
      ...rows.map((row) => `${row.label}: ${row.value}`),
      "",
      closing,
      "",
      brand,
    ].join("\n"),
    html: renderEmailHtml({
      theme: input.theme ?? SMARTPROP_EMAIL_THEME,
      title: SUBJECT,
      heading: SUBJECT,
      preheader: intro,
      blocks: [
        { kind: "paragraph", text: hello },
        { kind: "paragraph", text: intro },
        { kind: "fields", rows },
        { kind: "note", text: closing },
      ],
      footerNote: "Este aviso es automático.",
    }),
  };
}
