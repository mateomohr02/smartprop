import { z } from "zod";
import { FEATURE_KEYS, FeatureKeySchema, type FeatureKey } from "../enums/feature-key.enum.js";
import { PlanSlugSchema } from "../enums/plan-slug.enum.js";
import {
  TenantFeatureSourceSchema,
  type TenantFeatureSource,
} from "../enums/tenant-feature-source.enum.js";

/* ---------------------------------------------------------------------------------------------------------
 * featuresSnapshot (`Subscription.featuresSnapshot`, D5): copia de las features del plan al contratar.
 * ------------------------------------------------------------------------------------------------------- */

export const FEATURES_SNAPSHOT_VERSION = 1;

const uniqueKeys = (keys: readonly FeatureKey[]) => new Set(keys).size === keys.length;

/**
 * Formato del snapshot por tenant que lee `requireFeature` y el sitio. Versionado para poder evolucionarlo
 * con *expand* sin migrar filas:
 *   `{ "version": 1, "planSlug": "premium", "features": ["blog", "i18n", ...] }`
 * Cambiar `Plan.features` NO toca snapshots existentes; solo un cambio de plan o contratar regraba uno.
 */
export const FeaturesSnapshotSchema = z.object({
  version: z.literal(FEATURES_SNAPSHOT_VERSION, "La versión del snapshot no es válida"),
  planSlug: PlanSlugSchema,
  features: z.array(FeatureKeySchema).refine(uniqueKeys, "Las funcionalidades no pueden repetirse"),
});
export type FeaturesSnapshot = z.infer<typeof FeaturesSnapshotSchema>;

export function buildFeaturesSnapshot(
  planSlug: FeaturesSnapshot["planSlug"],
  features: readonly FeatureKey[],
): FeaturesSnapshot {
  return {
    version: FEATURES_SNAPSHOT_VERSION,
    planSlug,
    features: [...new Set(features)],
  };
}

const KNOWN_KEYS: ReadonlySet<string> = new Set(FEATURE_KEYS);

/**
 * Features que habilita un snapshot guardado, leído de forma **tolerante y que falla cerrado**:
 *  - acepta el formato versionado y el arreglo pelado (`Plan.features` copiado tal cual);
 *  - ignora claves que esta versión del código no conoce (un snapshot grabado por una versión más nueva, o
 *    una clave retirada, no rompe a una réplica vieja durante un canary: *expand/contract*, D4);
 *  - cualquier otra forma (nulo, texto, objeto sin lista) habilita **nada**.
 */
export function featuresFromSnapshot(raw: unknown): FeatureKey[] {
  const list: unknown = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.features)
      ? raw.features
      : [];
  const out = new Set<FeatureKey>();
  for (const item of list as unknown[]) {
    if (typeof item === "string" && KNOWN_KEYS.has(item)) out.add(item as FeatureKey);
  }
  return [...out];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/* ---------------------------------------------------------------------------------------------------------
 * TenantFeature (D1.1): add-ons y features a medida encima del plan.
 * ------------------------------------------------------------------------------------------------------- */

/** Valores permitidos en `TenantFeature.config`: escalares (nada anidado, sin HTML ni código). */
const ConfigValueSchema = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);
export const MAX_TENANT_FEATURE_CONFIG_KEYS = 20;

export const TenantFeatureConfigSchema = z
  .record(z.string().min(1).max(60), ConfigValueSchema, "La configuración no es válida")
  .refine(
    (config) => Object.keys(config).length <= MAX_TENANT_FEATURE_CONFIG_KEYS,
    `La configuración admite hasta ${MAX_TENANT_FEATURE_CONFIG_KEYS} claves`,
  );
export type TenantFeatureConfig = z.infer<typeof TenantFeatureConfigSchema>;

/** `TenantFeature (tenantId, featureKey, enabled, source, config)`; único por `(tenantId, featureKey)`. */
export const TenantFeatureSchema = z.object({
  tenantId: z.uuid(),
  featureKey: FeatureKeySchema,
  enabled: z.boolean("Indicá si la funcionalidad está activa"),
  source: TenantFeatureSourceSchema,
  config: TenantFeatureConfigSchema.default({}),
});
export type TenantFeature = z.infer<typeof TenantFeatureSchema>;

/** Salida del backoffice: sin `tenantId` (va en la ruta). */
export const TenantFeatureDtoSchema = z.object({
  featureKey: FeatureKeySchema,
  enabled: z.boolean(),
  source: TenantFeatureSourceSchema,
  config: TenantFeatureConfigSchema,
});
export type TenantFeatureDto = z.infer<typeof TenantFeatureDtoSchema>;

/** Orígenes que el superadmin puede fijar a mano; las de `plan` salen del snapshot, no se cargan. */
const MANUAL_SOURCES = ["addon", "custom"] as const satisfies readonly TenantFeatureSource[];

/**
 * `PUT /admin/tenants/:id/features`: la lista COMPLETA de add-ons y features a medida del tenant. Estricto:
 * un `tenantId` en el body se rechaza (el tenant sale de la ruta y de la sesión del superadmin, nunca del body).
 */
export const UpdateTenantFeaturesSchema = z.strictObject({
  features: z
    .array(
      z.strictObject({
        featureKey: FeatureKeySchema,
        enabled: z.boolean("Indicá si la funcionalidad está activa"),
        source: z.enum(MANUAL_SOURCES, "El origen debe ser add-on o a medida"),
        config: TenantFeatureConfigSchema.default({}),
      }),
    )
    .max(FEATURE_KEYS.length, "Hay demasiadas funcionalidades")
    .refine(
      (rows) => new Set(rows.map((r) => r.featureKey)).size === rows.length,
      "Una funcionalidad no puede repetirse",
    ),
});
export type UpdateTenantFeatures = z.infer<typeof UpdateTenantFeaturesSchema>;

/**
 * Features efectivas de un tenant = las del snapshot + las filas `TenantFeature` con `enabled`.
 * Una fila `enabled = false` NO quita una feature del plan (regla propuesta, ver informe M8-01): "el plan
 * habilita, el tenant decide si muestra" (D1.1) se resuelve en `TenantSite.sections[].enabled`, no acá.
 * Lo consume `requireFeature` y se inyecta como `FeatureSet` al sitio y a las rutas.
 */
export function resolveEffectiveFeatures(
  snapshot: unknown,
  rows: readonly Pick<TenantFeature, "featureKey" | "enabled">[] = [],
): FeatureKey[] {
  const out = new Set<FeatureKey>(featuresFromSnapshot(snapshot));
  for (const row of rows) {
    if (row.enabled && KNOWN_KEYS.has(row.featureKey)) out.add(row.featureKey);
  }
  return [...out];
}
