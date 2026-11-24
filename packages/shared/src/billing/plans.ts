import { z } from "zod";
import { BillingCycleSchema } from "../enums/billing-cycle.enum.js";
import { FeatureKeySchema, type FeatureKey } from "../enums/feature-key.enum.js";
import { PLAN_SLUGS, PlanSlugSchema, type PlanSlug } from "../enums/plan-slug.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { BillingAmountSchema, BillingPriceSchema } from "./money.js";
import { BillingCurrencySchema } from "../enums/billing-currency.enum.js";

/**
 * Features de cada plan: la tabla de D5 (cerrada), acumulativa. Es la fuente del seed de `Plan.features`
 * (M8-02) y de `featuresSnapshot` al contratar. Los PRECIOS no viven acá: están pendientes (D14) y los carga
 * el seed/backoffice.
 *  - Base: sitio, propiedades, mapa, blog, CRM, usuarios ilimitados, UTM, métricas generales y top 5 de
 *    búsquedas sin resultados (no son claves: están en todos los planes).
 *  - Premium: + detalle completo de búsquedas sin resultados, métricas segmentadas, embudo y segundo idioma.
 *  - Pro: + gestión, informe de mercado y alertas para visitantes (futuros).
 *  - Full: + IA y prioridad en features a medida (futuros).
 */
const BASE_FEATURES = ["blog"] as const satisfies readonly FeatureKey[];
const PREMIUM_FEATURES = [
  ...BASE_FEATURES,
  "search.unmet.full",
  "metrics.segmented",
  "metrics.funnel",
  "i18n",
] as const satisfies readonly FeatureKey[];
const PRO_FEATURES = [
  ...PREMIUM_FEATURES,
  "management",
  "market.report",
  "visitor.alerts",
] as const satisfies readonly FeatureKey[];
const FULL_FEATURES = [
  ...PRO_FEATURES,
  "ai",
  "custom.priority",
] as const satisfies readonly FeatureKey[];

export const PLAN_FEATURES: Readonly<Record<PlanSlug, readonly FeatureKey[]>> = {
  base: BASE_FEATURES,
  premium: PREMIUM_FEATURES,
  pro: PRO_FEATURES,
  full: FULL_FEATURES,
};

export const PLAN_NAMES: Readonly<Record<PlanSlug, string>> = {
  base: "Base",
  premium: "Premium",
  pro: "Pro",
  full: "Full",
};

/** Al lanzamiento se venden solo Base y Premium (D5); Pro y Full son "Próximamente". */
export const PLAN_SELLABLE_AT_LAUNCH: Readonly<Record<PlanSlug, boolean>> = {
  base: true,
  premium: true,
  pro: false,
  full: false,
};

/** De menor a mayor: sirve para decir si un cambio es subir o bajar de plan. */
export function comparePlans(a: PlanSlug, b: PlanSlug): number {
  return PLAN_SLUGS.indexOf(a) - PLAN_SLUGS.indexOf(b);
}

const uniqueFeatures = (keys: readonly FeatureKey[]) => new Set(keys).size === keys.length;

const planFeaturesSchema = z
  .array(FeatureKeySchema)
  .refine(uniqueFeatures, "Las funcionalidades no pueden repetirse");

/** `Plan` (E01): `slug` único; `priceAmount` entero en la unidad mínima, en ARS. Sin USD (D7). */
export const PlanSchema = z.object({
  id: z.uuid(),
  slug: PlanSlugSchema,
  name: z.string().min(1).max(40),
  features: planFeaturesSchema,
  priceAmount: BillingAmountSchema,
  currency: BillingCurrencySchema,
  billingCycle: BillingCycleSchema,
  isSellable: z.boolean(),
});
export type Plan = z.infer<typeof PlanSchema>;

/**
 * Precio de un plan en un ciclo (D43.4; `PlanPrice`). El precio de cada ciclo es un dato, no un descuento calculado.
 */
export const PlanPriceDtoSchema = z.object({
  billingCycle: BillingCycleSchema,
  amount: BillingAmountSchema,
  currency: BillingCurrencySchema,
});
export type PlanPriceDto = z.infer<typeof PlanPriceDtoSchema>;

/** Plan tal como lo ven el sitio comercial y el panel: sin `id` de base de datos. */
export const PlanDtoSchema = z.object({
  slug: PlanSlugSchema,
  name: z.string(),
  features: planFeaturesSchema,
  price: BillingPriceSchema,
  billingCycle: BillingCycleSchema,
  isSellable: z.boolean(),
  /**
   * Expand (D43): un precio por ciclo contratable. Opcional: una API anterior no lo manda. `price` y
   * `billingCycle` siguen siendo el precio mensual hasta la contracción.
   */
  prices: z
    .array(PlanPriceDtoSchema)
    .refine(
      (list) => new Set(list.map((p) => p.billingCycle)).size === list.length,
      "Los ciclos de precio no pueden repetirse",
    )
    .optional(),
  /** Expand (D43.2): arancel de configuración de lista (ARS, unidad mínima). */
  setupListAmount: BillingAmountSchema.optional(),
  /**
   * Arancel «en llamada» (D43, enmienda 3). El panel del tenant (`GET /billing/plans`) NO lo recibe: la API no lo
   * manda. Sigue siendo opcional solo por compatibilidad con versiones anteriores; el único DTO que lo lleva es
   * `AdminPlanDto` (backoffice). Nadie del panel debe leerlo ni mostrarlo.
   */
  setupCallAmount: BillingAmountSchema.optional(),
});
export type PlanDto = z.infer<typeof PlanDtoSchema>;

export const PlanListDtoSchema = z.object({ items: z.array(PlanDtoSchema) });
export type PlanListDto = z.infer<typeof PlanListDtoSchema>;
export const PlanListResponseSchema = apiSuccessSchema(PlanListDtoSchema);
export type PlanListResponse = z.infer<typeof PlanListResponseSchema>;

export function toPlanDto(plan: Plan): PlanDto {
  return {
    slug: plan.slug,
    name: plan.name,
    features: [...plan.features],
    price: { amount: plan.priceAmount, currency: plan.currency },
    billingCycle: plan.billingCycle,
    isSellable: plan.isSellable,
  };
}

/**
 * Plan para el backoffice (D43.2, `GET /admin/plans`, solo superadmin). Trae el `id` que necesita
 * `CreateSetupChargeRequest.planId` y los dos aranceles de configuración, incluido el «en llamada», que el panel del
 * tenant no recibe (D43, enmienda 3). Expand: schema nuevo, `PlanDto` no cambia.
 */
export const AdminPlanDtoSchema = z.object({
  id: z.uuid(),
  slug: PlanSlugSchema,
  name: z.string().min(1).max(40),
  isSellable: z.boolean(),
  currency: BillingCurrencySchema,
  setupListAmount: BillingAmountSchema,
  setupCallAmount: BillingAmountSchema,
  /** Un precio por ciclo contratable, sin ciclos repetidos. */
  prices: z
    .array(PlanPriceDtoSchema)
    .refine(
      (list) => new Set(list.map((p) => p.billingCycle)).size === list.length,
      "Los ciclos de precio no pueden repetirse",
    ),
});
export type AdminPlanDto = z.infer<typeof AdminPlanDtoSchema>;

export const AdminPlanListDtoSchema = z.object({ items: z.array(AdminPlanDtoSchema) });
export type AdminPlanListDto = z.infer<typeof AdminPlanListDtoSchema>;
export const AdminPlanListResponseSchema = apiSuccessSchema(AdminPlanListDtoSchema);
export type AdminPlanListResponse = z.infer<typeof AdminPlanListResponseSchema>;
