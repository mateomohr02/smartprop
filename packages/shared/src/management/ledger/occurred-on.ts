import { localDaysBetween } from "../common/local-day.js";

/**
 * Hasta cuántos días hacia atrás se puede fechar un asiento sin ser `owner` (decisión O-15: sin cierre de
 * período en la v1). Más antiguo: solo el `owner`, y lo registra `AuditLog`.
 */
export const LEDGER_MAX_BACKDATE_DAYS = 62;

export type OccurredOnCheck = "ok" | "future" | "too_old";

/**
 * Clasifica la fecha de un asiento contra «hoy» (el día local del tenant, calculado con el `Clock`).
 * `future`: posterior a hoy, nunca permitido (422 `BACKDATE_NOT_ALLOWED`). `too_old`: más de 62 días atrás,
 * permitido solo al `owner`. Ambas fechas son `YYYY-MM-DD` válidas; si no, lanza `RangeError`.
 */
export function classifyOccurredOn(occurredOn: string, today: string): OccurredOnCheck {
  const daysAgo = localDaysBetween(occurredOn, today);
  if (daysAgo < 0) return "future";
  if (daysAgo > LEDGER_MAX_BACKDATE_DAYS) return "too_old";
  return "ok";
}
