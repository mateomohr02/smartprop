import {
  alertDedupeKey,
  installmentDaysOverdue,
  overdueSeverity,
  parseAlertData,
} from "@smartprop/shared";
import type {
  NewAlert,
  OverdueInstallmentRow,
} from "../../db/repositories/management/alerts.repository.js";

/**
 * Mora (L21-02, L21-03; GM4-07): UNA alerta `overdue` por cuota emitida o parcial vencida, con la clave `overdue:<installmentId>`.
 * Funcion PURA: «hoy» es el dia local del tenant (con el `Clock` inyectado). La severidad la da `overdueSeverity` de
 * `packages/shared` (`warning` de 1 a 30 dias de atraso, `critical` desde 31). `data` lleva SOLO numeros y codigos cerrados (dias de
 * atraso, saldo de capital impago y moneda) y se valida con el schema estricto: ni nombres, ni direcciones, ni el ID del inquilino.
 * El inquilino y el contrato viajan en las columnas `personId` y `contractId` de la alerta (IDs), no en `data`.
 *
 * Que la alerta se actualice (los dias suben cada dia), se cierre (la cuota se cobro o se anulo: deja de venir en `rows`) o se
 * reabra (una reversa vuelve a dejar la cuota vencida) lo decide `planAlertActions`, igual que con las demas alertas del job.
 */

export interface OverdueResult {
  desired: NewAlert[];
  /** Alertas cuyo `data` no paso el schema estricto: no se escriben. */
  invalid: number;
}

export function computeOverdueAlerts(
  rows: readonly OverdueInstallmentRow[],
  today: string,
): OverdueResult {
  const desired: NewAlert[] = [];
  let invalid = 0;
  for (const row of rows) {
    const daysOverdue = installmentDaysOverdue({ status: "issued", dueDate: row.dueDate }, today);
    const severity = overdueSeverity(daysOverdue);
    // Una cuota que todavia no vencio (o con un atraso que el diseño no define) no abre alerta.
    if (severity === null) continue;
    try {
      desired.push({
        type: "overdue",
        dedupeKey: alertDedupeKey.overdue(row.id),
        severity,
        contractId: row.contractId,
        personId: row.lesseeId,
        installmentId: row.id,
        data: parseAlertData("overdue", {
          daysOverdue,
          amount: row.unpaidAmount,
          currency: row.currency,
        }),
      });
    } catch {
      invalid += 1;
    }
  }
  return { desired, invalid };
}
