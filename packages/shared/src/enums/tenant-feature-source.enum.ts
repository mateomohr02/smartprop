import { z } from "zod";

/** Origen de una `TenantFeature` (D1.1): el plan, un add-on contratado o una feature a medida. */
export const TENANT_FEATURE_SOURCES = ["plan", "addon", "custom"] as const;
export const TenantFeatureSourceSchema = z.enum(
  TENANT_FEATURE_SOURCES,
  "El origen de la funcionalidad no es válido",
);
export type TenantFeatureSource = z.infer<typeof TenantFeatureSourceSchema>;
