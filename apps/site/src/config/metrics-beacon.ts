import { isProductionEnv } from "./indexing";

/**
 * Regla unica de las metricas del sitio (D3, L05): quien decide si el beacon se monta y si `/api/e*` reenvia a la API.
 * Sin dependencias (ni `server-only`), para usarla desde paginas, rutas, `instrumentation.ts` y pruebas.
 *
 *  - `production`: `VERCEL_ENV=production`. Es la unica regla de un despliegue de Vercel.
 *  - `local`: `SITE_METRICS_BEACON=local`, SOLO para entornos locales (la demo, `pnpm demo`). Exige que NO haya
 *    `VERCEL_ENV`: un despliegue de Vercel (preview, development o production) siempre lo define, asi que la variable
 *    nunca habilita metricas ahi. Si aparece junto a `VERCEL_ENV` es una mala configuracion y el arranque falla
 *    (`assertMetricsBeaconConfig`), en vez de ignorarla en silencio y perder o ensuciar metricas sin que nadie se entere.
 *  - `off`: todo lo demas (vistas previas, desarrollo).
 */
export type MetricsBeaconMode = "production" | "local" | "off";

type Source = Record<string, string | undefined>;

export const METRICS_BEACON_LOCAL = "local";

/** Texto del error cuando la variable local convive con `VERCEL_ENV` o trae un valor desconocido; `null` si esta bien. */
export function metricsBeaconConfigIssue(source: Source): string | null {
  const flag = source.SITE_METRICS_BEACON?.trim();
  if (!flag) return null;
  if (source.VERCEL_ENV) {
    return "SITE_METRICS_BEACON solo es para entornos locales y no puede combinarse con VERCEL_ENV (despliegue de Vercel): quitala";
  }
  if (flag !== METRICS_BEACON_LOCAL) {
    return `SITE_METRICS_BEACON solo admite el valor "${METRICS_BEACON_LOCAL}"`;
  }
  return null;
}

/** Falla (con mensaje sin valores) si la configuracion de metricas es invalida. Se llama al arrancar el servidor. */
export function assertMetricsBeaconConfig(source: Source): void {
  const issue = metricsBeaconConfigIssue(source);
  if (issue) throw new Error(`Entorno invalido: ${issue}`);
}

export function metricsBeaconMode(source: Source = process.env): MetricsBeaconMode {
  assertMetricsBeaconConfig(source);
  if (isProductionEnv(source.VERCEL_ENV)) return "production";
  return source.SITE_METRICS_BEACON?.trim() === METRICS_BEACON_LOCAL ? "local" : "off";
}

/** `true` si el beacon debe montarse y `/api/e*` debe reenviar (el modo borrador y la vista previa se excluyen aparte). */
export function metricsBeaconEnabled(source: Source = process.env): boolean {
  return metricsBeaconMode(source) !== "off";
}

/**
 * IP de reemplazo del visitante, SOLO en modo local: un navegador que abre el sitio directo (sin proxy de plataforma)
 * no manda la cabecera de IP y la ingesta exige una. En produccion nunca hay reemplazo: sin IP el evento se descarta.
 */
export function localClientIpFallback(source: Source = process.env): string | undefined {
  return metricsBeaconMode(source) === "local" ? "127.0.0.1" : undefined;
}
