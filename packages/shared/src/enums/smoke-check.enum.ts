import { z } from "zod";

/**
 * Verificaciones del smoke test (D1.5 punto 4, D4 "Liberación", NF-06). Hay dos perfiles (ver `SMOKE_PROFILES`
 * en `admin/smoke.ts`): el de onboarding de un tenant nuevo y el de una liberación de la plantilla.
 */
export const SMOKE_CHECKS = [
  "home_200",
  "listing_200",
  "sitemap_real_domain",
  "robots_production",
  "legacy_host_301",
  "version_header",
  "event_ingest",
  "lead_test_received",
  "email_test_sent",
] as const;
export const SmokeCheckSchema = z.enum(SMOKE_CHECKS, "La verificación del smoke test no es válida");
export type SmokeCheck = z.infer<typeof SmokeCheckSchema>;

export const SMOKE_PROFILE_NAMES = ["onboarding", "release"] as const;
export const SmokeProfileSchema = z.enum(
  SMOKE_PROFILE_NAMES,
  "El perfil del smoke test no es válido",
);
export type SmokeProfile = z.infer<typeof SmokeProfileSchema>;
