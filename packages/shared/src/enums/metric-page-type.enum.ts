import { z } from "zod";

/** Tipo de página (D3): se guarda el tipo, nunca la URL. */
export const METRIC_PAGE_TYPES = [
  "home",
  "listing",
  "property_detail",
  "blog",
  "post_detail",
  "services",
  "about",
  "contact",
  "legal",
] as const;
export const MetricPageTypeSchema = z.enum(METRIC_PAGE_TYPES, "El tipo de página no es válido");
export type MetricPageType = z.infer<typeof MetricPageTypeSchema>;
