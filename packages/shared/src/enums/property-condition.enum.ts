import { z } from "zod";

/** Estado de conservación del inmueble (`Property.condition`). */
export const PROPERTY_CONDITIONS = [
  "new",
  "under_construction",
  "excellent",
  "good",
  "to_renovate",
] as const;
export const PropertyConditionSchema = z.enum(
  PROPERTY_CONDITIONS,
  "El estado de conservación no es válido",
);
export type PropertyCondition = z.infer<typeof PropertyConditionSchema>;
