import "server-only";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

/**
 * Datos del visitante que el SERVIDOR del sitio lee del request REAL (nunca del cuerpo ni de un dato que mande el
 * navegador): IP, user-agent y geolocalizacion. Los usan el formulario de contacto (`/api/leads`) y el beacon de
 * metricas (`/api/e`); la API los recibe firmados (`x-sp-client-ip`, `x-sp-user-agent`) y solo los usa en memoria.
 *
 * IP del visitante, en orden:
 *  1. `cf-connecting-ip`, SOLO si el request trae el secreto de origen de Cloudflare (`x-sp-cf-secret`, que una
 *     regla de transformacion de Cloudflare agrega y que coincide con `CF_ORIGIN_SECRET`). Sin ese secreto
 *     `cf-connecting-ip` es una cabecera que el visitante puede escribir y se ignora.
 *  2. La cabecera que FIJA la plataforma (`x-vercel-forwarded-for`, o `x-real-ip` si se configura): Vercel la
 *     sobrescribe, el visitante no puede elegirla.
 * NUNCA `x-forwarded-for` (el primer valor puede venir del visitante). `x-real-ip` solo es de fiar detras de un proxy
 * que SOBRESCRIBE la cabecera (Vercel lo hace); en un servidor expuesto directamente la escribe el visitante.
 */
export const CF_SECRET_HEADER = "x-sp-cf-secret";
export const CLIENT_IP_HEADERS = ["x-vercel-forwarded-for", "x-real-ip"] as const;
export type ClientIpHeader = (typeof CLIENT_IP_HEADERS)[number];

export interface VisitorConfig {
  /** Cabecera de la plataforma con la IP del visitante. */
  clientIpHeader: ClientIpHeader;
  /** Si esta, `cf-connecting-ip` se acepta cuando el request trae este mismo secreto en `x-sp-cf-secret`. */
  cfOriginSecret: string | undefined;
}

type HeaderReader = Pick<Headers, "get">;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Una IP v4 o v6 valida (en minusculas) o `null`. Una lista (con coma) es INVALIDA: las cabeceras de la plataforma
 * traen un solo valor; una coma indica que algun proxy agrego o que el visitante escribio otros, y elegir el
 * primero seria elegir el que el visitante controla. Falla cerrado.
 */
function parseIp(value: string | null): string | null {
  const text = value?.trim();
  if (!text || text.length > 45 || text.includes(",") || isIP(text) === 0) return null;
  return text.toLowerCase();
}

export function resolveClientIp(headers: HeaderReader, config: VisitorConfig): string | null {
  const presented = headers.get(CF_SECRET_HEADER);
  if (config.cfOriginSecret && presented !== null && safeEqual(presented, config.cfOriginSecret)) {
    const viaCloudflare = parseIp(headers.get("cf-connecting-ip"));
    if (viaCloudflare) return viaCloudflare;
  }
  return parseIp(headers.get(config.clientIpHeader));
}

/**
 * IP del visitante para el beacon y el formulario: la de la plataforma (`resolveClientIp`) y, SOLO si falta, la de
 * reemplazo del modo local (`localClientIpFallback`: `SITE_METRICS_BEACON=local` sin `VERCEL_ENV`, la demo). El `??` solo
 * actua ante ausencia: una cabecera presente pero invalida (lista con coma, texto) NO se reemplaza. Sin reemplazo
 * (produccion y Vercel) el comportamiento no cambia: `null` y el llamador descarta o responde 503.
 */
export function resolveVisitorIp(
  headers: HeaderReader,
  config: VisitorConfig,
  fallback: string | undefined,
): string | null {
  const presented = headers.get(config.clientIpHeader);
  const resolved = resolveClientIp(headers, config);
  if (resolved !== null) return resolved;
  return presented === null || presented.trim() === "" ? (fallback ?? null) : null;
}

/** Largo maximo del user-agent que acepta la API (`USER_AGENT_MAX`). */
const USER_AGENT_MAX = 512;

/**
 * User-agent del request, listo para ir en una cabecera firmada: solo ASCII imprimible (un caracter fuera de ese
 * rango rompe el `fetch` o cambia al pasar por un proxy y la firma dejaria de coincidir) y sin espacios en los
 * bordes (Node los recorta al recibir). `null` si falta.
 */
export function resolveUserAgent(headers: HeaderReader): string | null {
  const raw = headers.get("user-agent");
  if (raw === null) return null;
  const clean = raw
    .replace(/[^\x20-\x7e]/g, "?")
    .trim()
    .slice(0, USER_AGENT_MAX)
    .trim();
  return clean.length > 0 ? clean : null;
}

export interface VisitorGeo {
  country?: string;
  region?: string;
}

/** Pais y region de los encabezados de geolocalizacion de Vercel; lo que no cumple el formato del contrato se omite. */
export function resolveGeo(headers: HeaderReader): VisitorGeo {
  const country = headers.get("x-vercel-ip-country")?.trim().toUpperCase();
  const region = headers.get("x-vercel-ip-country-region")?.trim().toUpperCase();
  return {
    ...(country && /^[A-Z]{2}$/.test(country) ? { country } : {}),
    ...(region && /^[A-Z0-9]{1,3}$/.test(region) ? { region } : {}),
  };
}
