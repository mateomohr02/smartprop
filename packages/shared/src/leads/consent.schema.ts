import { z } from "zod";
import { CONSENT_TEXT_VERSION_MAX } from "./limits.js";

/**
 * Versión del texto de consentimiento que el visitante vio y aceptó. Es `TenantSite.legal.privacy.version`
 * (entero, ver `LegalDocSchema`); la API la guarda en `Consent.textVersion` junto con la fecha (D6).
 */
export const ConsentTextVersionSchema = z
  .number("La versión del consentimiento debe ser un número")
  .int("La versión del consentimiento debe ser un número entero")
  .min(1, "La versión mínima del consentimiento es 1")
  .max(CONSENT_TEXT_VERSION_MAX, "La versión del consentimiento es demasiado alta");
export type ConsentTextVersion = z.infer<typeof ConsentTextVersionSchema>;

/** Consentimiento registrado de un contacto (solo panel: es dato personal, SEC-11). */
export const ConsentDtoSchema = z.object({
  textVersion: ConsentTextVersionSchema,
  acceptedAt: z.iso.datetime(),
});
export type ConsentDto = z.infer<typeof ConsentDtoSchema>;
