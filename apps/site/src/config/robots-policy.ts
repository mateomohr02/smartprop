import type { MetadataRoute } from "next";

/**
 * Politica de `robots.txt` (D1.2). Criterio de bots de IA: se permiten los que dan visibilidad (busqueda y
 * acciones pedidas por el usuario) y se bloquean los que solo entrenan modelos. Los controles de cada
 * proveedor son independientes: bloquear `GPTBot` no saca al sitio de la busqueda de ChatGPT (`OAI-SearchBot`).
 */
export const SEARCH_AND_USER_BOTS = [
  "Googlebot",
  "Bingbot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
] as const;

export const TRAINING_ONLY_BOTS = ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot"] as const;

/** `/api/` y toda URL con query (filtros del listado, parametros UTM): D1.2. */
export const DISALLOWED_PATHS = ["/api/", "/*?"] as const;

export interface RobotsInput {
  isProduction: boolean;
  /** Origen publico del sitio, sin barra final. */
  siteUrl: string;
  /** Sitio de demo (D44): como fuera de produccion, ningun bot entra y no se ofrece sitemap. */
  isDemoSite?: boolean;
}

/**
 * Fuera de produccion todo bot queda afuera (`Disallow: /`, ademas del `X-Robots-Tag: noindex` de la config).
 * En produccion cada grupo repite los `Disallow`: un bot con grupo propio ignora el grupo `*`.
 */
export function buildRobots({
  isProduction,
  siteUrl,
  isDemoSite = false,
}: RobotsInput): MetadataRoute.Robots {
  if (!isProduction || isDemoSite) return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [
      { userAgent: [...SEARCH_AND_USER_BOTS], allow: "/", disallow: [...DISALLOWED_PATHS] },
      { userAgent: [...TRAINING_ONLY_BOTS], disallow: "/" },
      { userAgent: "*", allow: "/", disallow: [...DISALLOWED_PATHS] },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
