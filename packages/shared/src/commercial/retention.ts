import { COMMERCIAL_INQUIRY_RETENTION_DAYS } from "./limits.js";

/**
 * Reglas de anonimización de `CommercialInquiry` (job diario del worker, rol `system`).
 *
 *  - Corte: `createdAt <= now - 90 días` y `anonymizedAt IS NULL`.
 *  - Se ANULAN (NULL) los campos de COMMERCIAL_INQUIRY_ANONYMIZED_FIELDS; las columnas deben ser nullables.
 *  - Se CONSERVAN los campos de COMMERCIAL_INQUIRY_KEPT_FIELDS (no identifican a nadie): sirven para contar.
 *  - Se fija `anonymizedAt = now`. La operación es idempotente y no se deshace.
 *  - La anonimización no toca `readAt` ni `archivedAt`: el estado de gestión sobrevive.
 *  - El aviso por outbox no guarda datos personales, así que no hay nada más que limpiar allí.
 */
export const COMMERCIAL_INQUIRY_ANONYMIZED_FIELDS = ["name", "email", "phone", "message"] as const;
export type CommercialInquiryAnonymizedField =
  (typeof COMMERCIAL_INQUIRY_ANONYMIZED_FIELDS)[number];

export const COMMERCIAL_INQUIRY_KEPT_FIELDS = [
  "id",
  "createdAt",
  "readAt",
  "archivedAt",
  "consentTextVersion",
  "anonymizedAt",
] as const;

const DAY_MS = 86_400_000;

/** Instante de corte: las consultas creadas en o antes de este instante deben anonimizarse. */
export function commercialInquiryAnonymizeCutoff(now: Date): Date {
  return new Date(now.getTime() - COMMERCIAL_INQUIRY_RETENTION_DAYS * DAY_MS);
}

/** `true` si la consulta ya cumplió la retención y no fue anonimizada. */
export function isCommercialInquiryDueForAnonymization(
  inquiry: { createdAt: Date; anonymizedAt: Date | null },
  now: Date,
): boolean {
  return (
    inquiry.anonymizedAt === null &&
    inquiry.createdAt.getTime() <= commercialInquiryAnonymizeCutoff(now).getTime()
  );
}
