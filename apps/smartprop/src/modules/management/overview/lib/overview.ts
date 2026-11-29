import { INSTALLMENT_STATUSES, type InstallmentStatus } from "@smartprop/shared";

type ByStatus = Record<InstallmentStatus, number>;

/**
 * Porcentaje cobrado de lo facturado, solo para mostrar (barra y texto): 0 si no se facturo nada. Son dos enteros de
 * centavos de la misma moneda; el resultado no es un importe, por eso no hay riesgo de redondeo monetario.
 */
export function collectedPercent(collected: number, billed: number): number {
  if (billed <= 0) return 0;
  return Math.min(100, Math.floor((collected * 100) / billed));
}

/** Estados de cuota con al menos una cuota este mes, en el orden del ciclo de vida (las anuladas van aparte). */
export function visibleStatuses(
  byStatus: ByStatus,
): { status: InstallmentStatus; count: number }[] {
  return INSTALLMENT_STATUSES.filter((s) => s !== "void" && byStatus[s] > 0).map((status) => ({
    status,
    count: byStatus[status],
  }));
}

/** Cuotas del mes sin contar las anuladas. */
export function liveInstallments(byStatus: ByStatus): number {
  return INSTALLMENT_STATUSES.filter((s) => s !== "void").reduce((sum, s) => sum + byStatus[s], 0);
}

/** El resumen no tiene nada que mostrar: sin contratos activos ni cuotas, deuda o saldos. */
export function isEmptyOverview(o: {
  activeContracts: number;
  installments: { byStatus: ByStatus };
  overdue: readonly unknown[];
  toSettle: readonly unknown[];
}): boolean {
  return (
    o.activeContracts === 0 &&
    INSTALLMENT_STATUSES.every((s) => o.installments.byStatus[s] === 0) &&
    o.overdue.length === 0 &&
    o.toSettle.length === 0
  );
}
