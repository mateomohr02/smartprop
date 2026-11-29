import { ALERT_TYPE_LABELS, type AlertDto } from "@smartprop/shared";
import { REVIEW_REASON_TEXTS } from "@/modules/management/installments/messages";
import { CASH_COVERAGE_PATH } from "@/modules/management/cash/lib/paths";
import { leasePath } from "@/modules/management/leases/lib/paths";
import { SETTLEMENTS_PATH } from "@/modules/management/settlements/lib/paths";
import { formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import {
  adjustmentsOfLeasePath,
  installmentPath,
  personPath,
} from "@/modules/management/shared/routes";
import { MESSAGES } from "../messages";

export interface AlertLink {
  label: string;
  href: string;
}

export interface AlertView {
  /** Que pasa, en una linea. */
  title: string;
  /** Detalle con los numeros de la alerta. */
  detail: string;
  /** A donde ir a resolverlo: la entidad (contrato, ajuste, cuota, persona). */
  links: AlertLink[];
}

function days(n: number): string {
  return n === 1 ? "1 día" : `${n} días`;
}

/** Cuando falta (o paso) el inicio de un periodo: `daysToPeriod` es negativo si el periodo ya empezo. */
function untilPeriod(daysToPeriod: number): string {
  if (daysToPeriod < 0) return "el período ya empezó";
  if (daysToPeriod === 0) return "el período empieza hoy";
  return `el período empieza en ${days(daysToPeriod)}`;
}

/**
 * Texto de una alerta a partir de su `data` (solo numeros, fechas y codigos: los nombres se resuelven al leer) y los
 * enlaces a la entidad que la origino. Es una funcion pura de la alerta: nada de esto se guarda.
 */
export function describeAlert(alert: AlertDto): AlertView {
  const links: AlertLink[] = [];
  const contract = alert.contract;
  if (contract) {
    links.push({ label: MESSAGES.links.contract(contract.number), href: leasePath(contract.id) });
  }
  if (contract && alert.installmentId) {
    links.push({
      label: MESSAGES.links.installment,
      href: installmentPath(contract.id, alert.installmentId),
    });
  }

  switch (alert.type) {
    case "overdue":
      return {
        title: ALERT_TYPE_LABELS.overdue,
        detail: `Atraso de ${days(alert.data.daysOverdue)} · saldo vencido ${formatMoney(alert.data.amount, alert.data.currency)}`,
        links,
      };
    case "adjustment_pending_index":
      if (contract) {
        links.push({
          label: MESSAGES.links.adjustments,
          href: adjustmentsOfLeasePath(contract.id),
        });
      }
      return {
        title: ALERT_TYPE_LABELS.adjustment_pending_index,
        detail: `Ajuste de ${formatPeriod(alert.data.effectivePeriod)} sin calcular: falta un valor del índice y ${untilPeriod(alert.data.daysToPeriod)}`,
        links,
      };
    case "adjustment_proposed":
      if (contract) {
        links.push({
          label: MESSAGES.links.adjustments,
          href: adjustmentsOfLeasePath(contract.id),
        });
      }
      return {
        title: ALERT_TYPE_LABELS.adjustment_proposed,
        detail: `Ajuste de ${formatPeriod(alert.data.effectivePeriod)} propuesto hace ${days(alert.data.daysProposed)} y sin confirmar; ${untilPeriod(alert.data.daysToPeriod)}`,
        links,
      };
    case "contract_ending":
      return {
        title: ALERT_TYPE_LABELS.contract_ending,
        detail: `Termina el ${formatLocalDay(alert.data.endDate)}, en ${days(alert.data.daysToEnd)}`,
        links,
      };
    case "owner_unsettled":
      if (alert.person) {
        links.push({ label: MESSAGES.links.person, href: personPath(alert.person.id) });
        links.push({
          label: MESSAGES.links.settlements,
          href: `${SETTLEMENTS_PATH}?propietario=${encodeURIComponent(alert.person.id)}`,
        });
      }
      return {
        title: ALERT_TYPE_LABELS.owner_unsettled,
        detail: `${alert.person ? `${alert.person.name}: ` : ""}saldo a favor de ${formatMoney(alert.data.amount, alert.data.currency)} sin liquidar hace ${days(alert.data.daysUnsettled)}`,
        links,
      };
    case "installment_draft":
      return {
        title: ALERT_TYPE_LABELS.installment_draft,
        detail: `Cuota de ${formatPeriod(alert.data.periodMonth)} en borrador: ${REVIEW_REASON_TEXTS[alert.data.reviewReason].label.toLowerCase()}`,
        links,
      };
    case "coverage_deficit":
      links.push({ label: MESSAGES.links.coverage, href: CASH_COVERAGE_PATH });
      return {
        title: ALERT_TYPE_LABELS.coverage_deficit,
        detail: `Faltan ${formatMoney(alert.data.deficitAmount, alert.data.currency)} para cubrir lo que se le debe a terceros`,
        links,
      };
  }
}
