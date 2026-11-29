import {
  alertDedupeKey,
  localDaysBetween,
  ownerUnsettledSeverity,
  parseAlertData,
} from "@smartprop/shared";
import type { NewAlert } from "../../db/repositories/management/alerts.repository.js";
import type { OwnerBalanceRow } from "../../db/repositories/management/owners-balance.repository.js";

/**
 * Propietarios sin liquidar (L21-07; GM6-06): UNA alerta `owner_unsettled` por propietario y moneda con saldo `2.1` POSITIVO y sin
 * liquidacion hace MAS de `ManagementSettings.unsettledOwnerAlertDays` dias, con la clave `owner_unsettled:<personId>:<moneda>`.
 * Funcion PURA: «hoy» es el dia local del tenant (con el `Clock` inyectado). La severidad la da `ownerUnsettledSeverity` de
 * `packages/shared` (`warning`; con el plazo igual al conteo todavia no alerta).
 *
 * ORIGEN de `daysUnsettled` (el diseño no lo fija; criterio conservador, hueco reportado en GM6-06): dias desde el PRIMER credito en
 * la `2.1` del propietario posterior a su ultima liquidacion emitida o pagada (desde que la plata empezo a esperar); si no hay
 * creditos posteriores, desde la fecha de esa liquidacion. Una liquidacion anulada no cuenta. Sin ninguna de las dos fechas no hay
 * base para contar y no se alerta. Asi un propietario que cobro hace poco tras un largo silencio no alerta de inmediato.
 *
 * `data` lleva SOLO dias, monto y moneda (schema estricto): el propietario viaja en la columna `personId` (un ID), nunca su nombre.
 * Que la alerta se actualice (los dias suben cada dia), se cierre (se liquido o el saldo dejo de ser positivo: deja de venir en
 * `rows`) o se reabra lo decide `planAlertActions`, igual que con las demas alertas del job.
 */

export interface UnsettledResult {
  desired: NewAlert[];
  /** Alertas cuyo `data` no paso el schema estricto: no se escriben. */
  invalid: number;
}

export function computeUnsettledAlerts(
  rows: readonly OwnerBalanceRow[],
  today: string,
  thresholdDays: number,
): UnsettledResult {
  const desired: NewAlert[] = [];
  let invalid = 0;
  for (const row of rows) {
    if (row.balance <= 0n) continue;
    const since = row.firstCreditOn ?? row.lastSettledOn;
    if (since === null) continue;
    const daysUnsettled = Math.max(0, localDaysBetween(since, today));
    const severity = ownerUnsettledSeverity({ daysUnsettled, thresholdDays });
    if (severity === null) continue;
    try {
      desired.push({
        type: "owner_unsettled",
        dedupeKey: alertDedupeKey.ownerUnsettled(row.personId, row.currency),
        severity,
        contractId: null,
        personId: row.personId,
        installmentId: null,
        data: parseAlertData("owner_unsettled", {
          daysUnsettled,
          // Un saldo que no cabe en un entero seguro no pasa el schema: se cuenta como invalido en vez de truncarse.
          amount: Number(row.balance),
          currency: row.currency,
        }),
      });
    } catch {
      invalid += 1;
    }
  }
  return { desired, invalid };
}
