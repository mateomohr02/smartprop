import { z } from "zod";

/**
 * D39: origen de una visita para las barras apiladas del panel. Es una clave ESTABLE derivada de la clasificación
 * de tráfico (`channel` + `platform`, ver `metricSourceOf`): cambia el texto de la leyenda, nunca la clave.
 *
 *  - `instagram`, `tiktok`, `facebook`, `google`, `whatsapp`: la plataforma, sea orgánica o paga.
 *  - `email`: canal email (sin plataforma).
 *  - `other_utm`: cualquier otro origen atribuido (Bing, asistentes de IA, referidos...).
 *  - `direct`: entró directo. `unattributed`: sin dato de origen (por ejemplo leads cargados a mano).
 *  - `other`: SOLO la serie agrupada «Otras» cuando hay más orígenes que `MAX_SOURCE_SERIES` (D39); no sale
 *    de la clasificación.
 */
export const METRIC_SOURCES = [
  "instagram",
  "tiktok",
  "facebook",
  "google",
  "whatsapp",
  "email",
  "other_utm",
  "direct",
  "unattributed",
  "other",
] as const;
export const MetricSourceSchema = z.enum(METRIC_SOURCES, "El origen no es válido");
export type MetricSource = z.infer<typeof MetricSourceSchema>;
