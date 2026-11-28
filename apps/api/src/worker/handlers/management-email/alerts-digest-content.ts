import {
  ALERT_SEVERITIES,
  ALERT_TYPES,
  AlertsDigestContentSchema,
  type AlertSeverity,
  type AlertType,
} from "@smartprop/shared";
import {
  renderEmailHtml,
  SMARTPROP_EMAIL_THEME,
  type EmailTheme,
} from "../../../integrations/email/index.js";
import type { BuiltEmail } from "../email-content.js";
import { formatLocalDay } from "./format.js";

/**
 * Contenido del resumen diario de alertas (`alerts_digest`, L21-12). SOLO conteos por severidad y por tipo, la cantidad de alertas
 * que aparecieron hoy y el enlace al panel: ningun nombre de persona, inmueble ni monto (INV-14, SEC-30). El asunto es fijo.
 */

const SUBJECT = "Resumen diario de alertas de gestión";
const TYPE_LABELS: Record<AlertType, string> = {
  overdue: "Cuotas vencidas",
  adjustment_pending_index: "Ajustes a la espera de un índice",
  adjustment_proposed: "Ajustes para confirmar",
  contract_ending: "Contratos por vencer",
  owner_unsettled: "Propietarios sin liquidar",
  installment_draft: "Cuotas en borrador",
  coverage_deficit: "Cobertura de fondos de terceros negativa",
};
const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  critical: "críticas",
  warning: "de advertencia",
  info: "informativas",
};

const plural = (count: number, one: string, many: string): string =>
  `${String(count)} ${count === 1 ? one : many}`;

export interface AlertsDigestInput {
  /** Conteos ya validados contra `AlertsDigestContentSchema` por el llamador (`parseAlertsDigestContent`). */
  localDay: string;
  newAlertsCount: number;
  bySeverity: Record<AlertSeverity, number>;
  byType: Record<AlertType, number>;
  /** Enlace absoluto a `/panel/gestion/alertas`; sin el, el email no lleva boton ni enlace. */
  panelUrl?: string;
  theme?: EmailTheme;
}

export function buildAlertsDigestEmail(input: AlertsDigestInput): BuiltEmail {
  // El contrato compartido valida el contenido (conteos enteros, dia local, ruta del panel).
  const content = AlertsDigestContentSchema.parse({
    localDay: input.localDay,
    newAlertsCount: input.newAlertsCount,
    summary: {
      total: ALERT_SEVERITIES.reduce((sum, severity) => sum + input.bySeverity[severity], 0),
      bySeverity: input.bySeverity,
      byType: input.byType,
    },
    panelPath: "/panel/gestion/alertas",
  });
  const { total, bySeverity, byType } = content.summary;
  const hello = "Hola:";
  const headline = `Tenés ${plural(total, "alerta abierta", "alertas abiertas")} de gestión al ${formatLocalDay(content.localDay)}.`;
  const fresh =
    content.newAlertsCount > 0
      ? `Hoy aparecieron ${plural(content.newAlertsCount, "alerta nueva", "alertas nuevas")}.`
      : "Hoy no aparecieron alertas nuevas.";
  const severityRows = ALERT_SEVERITIES.filter((severity) => bySeverity[severity] > 0)
    .reverse()
    .map((severity) => ({
      label: `Alertas ${SEVERITY_LABELS[severity]}`,
      value: String(bySeverity[severity]),
    }));
  const typeRows = ALERT_TYPES.filter((type) => byType[type] > 0).map((type) => ({
    label: TYPE_LABELS[type],
    value: String(byType[type]),
  }));
  const closing = "El detalle está en el panel; este resumen no incluye nombres ni montos.";

  return {
    subject: SUBJECT,
    text: [
      hello,
      "",
      headline,
      fresh,
      "",
      ...severityRows.map((row) => `${row.label}: ${row.value}`),
      "",
      ...typeRows.map((row) => `${row.label}: ${row.value}`),
      "",
      closing,
      ...(input.panelUrl ? ["", `Ver las alertas: ${input.panelUrl}`] : []),
    ].join("\n"),
    html: renderEmailHtml({
      theme: input.theme ?? SMARTPROP_EMAIL_THEME,
      title: SUBJECT,
      heading: SUBJECT,
      preheader: headline,
      blocks: [
        { kind: "paragraph", text: hello },
        { kind: "paragraph", text: headline },
        { kind: "paragraph", text: fresh },
        ...(severityRows.length > 0 ? [{ kind: "fields", rows: severityRows } as const] : []),
        ...(typeRows.length > 0 ? [{ kind: "fields", rows: typeRows } as const] : []),
        { kind: "note", text: closing },
      ],
      ...(input.panelUrl ? { action: { label: "Ver las alertas", url: input.panelUrl } } : {}),
      footerNote: "Resumen automático de SmartProp.",
    }),
  };
}
