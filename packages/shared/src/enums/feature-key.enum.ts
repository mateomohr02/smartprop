import { z } from "zod";

/**
 * Claves de feature (D5, D1.1): cada funcionalidad que un plan o un add-on habilita es una clave. La API la
 * verifica con `requireFeature(clave)`; el sitio y el editor de `TenantSite` la usan para decidir qué
 * secciones e idiomas están disponibles.
 *
 * Alcance: las claves que el sitio público (M4-01) y el panel de métricas (M6-01) necesitan. Las demás
 * (gestión, IA...) las suma el contrato de planes de M8 con *expand*: agregar una clave nunca rompe a los
 * consumidores.
 *  - `blog`: sección "Del blog" y rutas de blog (D1.2: los posts entran al sitemap solo con la feature activa).
 *  - `i18n`: segundo idioma del sitio (D1.4).
 *  - `metrics.segmented`: métricas segmentadas (canal, plataforma, campaña, geografía, secciones, página de
 *    entrada), fila de D5 "Métricas segmentadas". Premium en adelante.
 *  - `metrics.funnel` (M6-01): embudo por propiedad, tiempo de primera respuesta, días en el mercado y motivos
 *    de pérdida, fila de D5 con esas cuatro funcionalidades juntas. Premium en adelante.
 *  - `search.unmet.full`: detalle completo de "lo que buscan y no tenés"; sin ella, top 5 (D5).
 *
 * Reservadas por M8-01 (expand), filas de D5 de Pro y Full. Existen para que `PLAN_FEATURES` quede completo y los
 * planes Pro/Full sean datos, no código. `market.report`, `visitor.alerts`, `ai` y `custom.priority` están FUERA
 * del MVP-A: ninguna API ni pantalla las verifica todavía. `management` sí se verifica desde D47.
 *  - `management`: gestión inmobiliaria (alquileres, libro). Pro en adelante. Desde D47 la verifican **todas** las
 *    rutas de `/api/v1/management` con `requireFeature('management')`; está apagada para todos los tenants hasta
 *    que el superadmin la habilita.
 *  - `market.report`: informe de mercado de su zona (D13). Pro en adelante.
 *  - `visitor.alerts`: alertas para visitantes. Pro en adelante.
 *  - `ai`: IA (bot de WhatsApp, insights, blog y traducción automáticos). Solo Full.
 *  - `custom.priority`: prioridad en features a medida. Solo Full.
 */
export const FEATURE_KEYS = [
  "blog",
  "i18n",
  "metrics.segmented",
  "metrics.funnel",
  "search.unmet.full",
  "management",
  "market.report",
  "visitor.alerts",
  "ai",
  "custom.priority",
] as const;
export const FeatureKeySchema = z.enum(FEATURE_KEYS, "La funcionalidad no es válida");
export type FeatureKey = z.infer<typeof FeatureKeySchema>;
