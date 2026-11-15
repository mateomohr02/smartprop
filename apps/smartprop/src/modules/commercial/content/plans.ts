import { PLAN_NAMES, PLAN_SELLABLE_AT_LAUNCH, type PlanSlug } from "@smartprop/shared";

/**
 * Lo que incluye cada plan, en palabras del cliente. Fuente: tabla de D5 (cerrada) y pantalla M1 del prototipo.
 * Que un plan se venda o sea "Proximamente" sale de `PLAN_SELLABLE_AT_LAUNCH` (packages/shared), no de aca.
 */
export interface PlanCard {
  slug: PlanSlug;
  name: string;
  sellable: boolean;
  features: readonly string[];
}

const FEATURES: Readonly<Record<PlanSlug, readonly string[]>> = {
  base: [
    "Sitio propio, propiedades, mapa y blog",
    "CRM de leads, carga manual y visitas",
    "Usuarios ilimitados",
    "Generador de links con UTM",
    "Métricas generales",
    "Top 5 de búsquedas sin resultados",
  ],
  premium: [
    "Todo lo de Base",
    "Búsquedas sin resultados: detalle completo",
    "Métricas segmentadas y embudo por propiedad",
    "Tiempo de respuesta, días en el mercado y motivos de pérdida",
    "Segundo idioma",
  ],
  pro: ["Gestión inmobiliaria", "Informe de mercado de tu zona", "Alertas para visitantes"],
  full: [
    "IA: bot de WhatsApp, insights, blog y traducción automáticos",
    "Prioridad en funcionalidades a medida",
  ],
};

export const PLAN_CARDS: readonly PlanCard[] = (["base", "premium", "pro", "full"] as const).map(
  (slug) => ({
    slug,
    name: PLAN_NAMES[slug],
    sellable: PLAN_SELLABLE_AT_LAUNCH[slug],
    features: FEATURES[slug],
  }),
);
