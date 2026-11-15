import { z } from "zod";
import { CONTROL_CHARS } from "../common/text.schema.js";
import {
  SmokeCheckSchema,
  SmokeProfileSchema,
  type SmokeCheck,
  type SmokeProfile,
} from "../enums/smoke-check.enum.js";

/**
 * Smoke test (NF-06; D1.5 punto 4; D4 "Liberación"). Dos perfiles:
 *  - `onboarding` (tenant nuevo, antes de pasar a `active`): home 200, sitemap con el dominio real, robots de
 *    producción, 301 desde `*.vercel.app` al dominio propio, lead de prueba recibido y email de prueba enviado
 *    desde el dominio de la inmobiliaria.
 *  - `release` (cada sitio de una liberación): home 200, una propiedad 200, sitemap con el dominio real,
 *    robots de producción, ingesta de un evento de prueba y `x-smartprop-version` igual al commit liberado.
 */
export const SMOKE_PROFILES: Readonly<Record<SmokeProfile, readonly SmokeCheck[]>> = {
  onboarding: [
    "home_200",
    "sitemap_real_domain",
    "robots_production",
    "legacy_host_301",
    "lead_test_received",
    "email_test_sent",
  ],
  release: [
    "home_200",
    "listing_200",
    "sitemap_real_domain",
    "robots_production",
    "event_ingest",
    "version_header",
  ],
};

/** Header con la versión (commit) que sirve el sitio: el smoke test de una liberación lo compara con el commit liberado. */
export const SITE_VERSION_HEADER = "x-smartprop-version";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * Resultado de un smoke test. Debe traer EXACTAMENTE las verificaciones de su perfil (ni de menos, que sería
 * un "verde" parcial, ni de más ni repetidas) y `passed` debe ser el AND de todas.
 */
export const SmokeResultSchema = z
  .strictObject({
    profile: SmokeProfileSchema,
    passed: z.boolean(),
    ranAt: UtcInstantSchema,
    checks: z
      .array(
        z.strictObject({
          check: SmokeCheckSchema,
          passed: z.boolean(),
          /** Detalle corto (p. ej. "HTTP 502"). Texto plano sin datos personales. */
          detail: z
            .string()
            .max(200)
            .refine((v) => !CONTROL_CHARS.test(v), "El detalle contiene caracteres no permitidos")
            .nullable()
            .default(null),
        }),
      )
      .min(1)
      .max(20),
  })
  .superRefine((r, ctx) => {
    const expected = SMOKE_PROFILES[r.profile];
    const got = r.checks.map((c) => c.check);
    if (new Set(got).size !== got.length) {
      ctx.addIssue({
        code: "custom",
        path: ["checks"],
        message: "Una verificación no puede repetirse",
      });
    }
    const missing = expected.filter((c) => !got.includes(c));
    const extra = got.filter((c) => !expected.includes(c));
    if (missing.length > 0 || extra.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["checks"],
        message: "Las verificaciones no coinciden con las del perfil del smoke test",
      });
    }
    if (r.passed !== r.checks.every((c) => c.passed)) {
      ctx.addIssue({
        code: "custom",
        path: ["passed"],
        message: "El resultado general no coincide con el de las verificaciones",
      });
    }
  });
export type SmokeResult = z.infer<typeof SmokeResultSchema>;

/** Arma un resultado coherente a partir de las verificaciones corridas (`passed` calculado). */
export function buildSmokeResult(
  profile: SmokeProfile,
  checks: readonly { check: SmokeCheck; passed: boolean; detail?: string | null }[],
  ranAt: Date,
): SmokeResult {
  return {
    profile,
    passed: checks.every((c) => c.passed),
    ranAt: ranAt.toISOString(),
    checks: checks.map((c) => ({ check: c.check, passed: c.passed, detail: c.detail ?? null })),
  };
}
