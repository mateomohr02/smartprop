import { z } from "zod";

/**
 * Claves de feature (D5, D1.1): cada funcionalidad que un plan o un add-on habilita es una clave. La API la
 * verifica con `requireFeature(clave)`; el sitio y el editor de `TenantSite` la usan para decidir qué
 * secciones e idiomas están disponibles.
 *
 * Alcance de M4-01: solo las claves que el sitio público necesita. Las demás (métricas, búsquedas, gestión,
 * IA...) las suma el contrato de planes de M8 con *expand*: agregar una clave nunca rompe a los consumidores.
 *  - `blog`: sección "Del blog" y rutas de blog (D1.2: los posts entran al sitemap solo con la feature activa).
 *  - `i18n`: segundo idioma del sitio (D1.4).
 *  - `metrics.segmented`, `search.unmet.full`: las nombra D5 como ejemplo; las usa el panel (M6).
 */
export const FEATURE_KEYS = ["blog", "i18n", "metrics.segmented", "search.unmet.full"] as const;
export const FeatureKeySchema = z.enum(FEATURE_KEYS, "La funcionalidad no es válida");
export type FeatureKey = z.infer<typeof FeatureKeySchema>;
