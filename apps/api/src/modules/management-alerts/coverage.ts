import {
  alertDedupeKey,
  computeCoverage,
  coverageDeficitSeverity,
  parseAlertData,
} from "@smartprop/shared";
import type { NewAlert } from "../../db/repositories/management/alerts.repository.js";
import type { CoverageSnapshot } from "../../db/repositories/management/coverage.queries.js";

/**
 * Cobertura de fondos de terceros negativa (L21-09; INV-07, O-49 y O-66; GM6-06): UNA alerta `coverage_deficit` `critical` por moneda
 * con faltante, con la clave `coverage_deficit:<moneda>` (la misma que levantan la reversa y el reconocimiento de un gasto). Funcion
 * PURA sobre las fotos de `coverage.queries.ts` (la UNICA consulta de cobertura) y `computeCoverage` de `packages/shared` (la misma
 * cuenta que el panel y los traspasos). `data` lleva SOLO el faltante y la moneda.
 *
 * La corrida diaria abre o actualiza la alerta mientras falte plata y la resuelve cuando la cobertura vuelve a ser `>= 0` (una moneda
 * que ya no tiene fotos tambien: deja de venir). Una alerta DESCARTADA no se reabre: la severidad no puede subir mas alla de
 * `critical` (`shouldReopenDismissedAlert`).
 */

export interface CoverageResult {
  desired: NewAlert[];
  /** Alertas cuyo `data` no paso el schema estricto: no se escriben. */
  invalid: number;
}

export function computeCoverageAlerts(snapshots: readonly CoverageSnapshot[]): CoverageResult {
  const desired: NewAlert[] = [];
  let invalid = 0;
  for (const snapshot of snapshots) {
    const coverage = computeCoverage({
      thirdPartyCashBalances: snapshot.cashAccounts.map((account) => account.balance),
      liabilityBalances: snapshot.liabilities,
    });
    const severity = coverageDeficitSeverity(coverage.deficit);
    if (severity === null) continue;
    try {
      desired.push({
        type: "coverage_deficit",
        dedupeKey: alertDedupeKey.coverageDeficit(snapshot.currency),
        severity,
        contractId: null,
        personId: null,
        installmentId: null,
        data: parseAlertData("coverage_deficit", {
          deficitAmount: Number(coverage.deficit),
          currency: snapshot.currency,
        }),
      });
    } catch {
      invalid += 1;
    }
  }
  return { desired, invalid };
}
