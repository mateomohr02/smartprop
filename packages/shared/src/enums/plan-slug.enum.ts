import { z } from "zod";

/**
 * Planes de SmartProp (D5): los cuatro se definen, pero al lanzamiento solo se venden Base y Premium (Pro y
 * Full aparecen como "Próximamente"; `Plan.isSellable`). Una sola definición: texto + `CHECK` en la base.
 */
export const PLAN_SLUGS = ["base", "premium", "pro", "full"] as const;
export const PlanSlugSchema = z.enum(PLAN_SLUGS, "El plan no es válido");
export type PlanSlug = z.infer<typeof PlanSlugSchema>;
