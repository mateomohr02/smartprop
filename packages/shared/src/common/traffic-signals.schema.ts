import { z } from "zod";

/**
 * Señales crudas de origen del tráfico que el navegador del visitante puede aportar (D3, "Atribución").
 * Las comparten el beacon de métricas y el formulario de contacto (atribución del lead). La API las
 * clasifica en canal / plataforma / campaña (`classifyTraffic`, módulo de métricas).
 *
 * Privacidad: solo viajan etiquetas de marketing, el host del referrer y el *tipo* de click id; nunca el
 * valor del `gclid`/`ttclid` (identifica un click), ni la URL completa, ni cookies, ni IP.
 */

/** Largo máximo de un parámetro UTM. */
export const UTM_PARAM_MAX = 100;

/** Valor admitido de un parámetro UTM: letras, números, `_`, `.`, `~`, espacio y `-` (1 a 100). */
export const UTM_PARAM_REGEX = /^[A-Za-z0-9_.~ -]{1,100}$/;

/**
 * Un valor inválido (vacío, largo, con caracteres fuera del conjunto) se **ignora** (queda `undefined`) en vez de
 * invalidar el evento: una etiqueta de marketing mal armada no debe costar una visita ni un lead. Es lo mismo que
 * hace la API. Las claves desconocidas siguen siendo error.
 */
const utmParam = (label: string) =>
  z
    .string(`${label} debe ser un texto`)
    .trim()
    .max(UTM_PARAM_MAX, `${label} no puede superar los ${UTM_PARAM_MAX} caracteres`)
    .regex(UTM_PARAM_REGEX, `${label} contiene caracteres no permitidos`)
    .optional()
    .catch(undefined);

export const UtmParamsSchema = z.strictObject({
  source: utmParam("utm_source"),
  medium: utmParam("utm_medium"),
  campaign: utmParam("utm_campaign"),
  content: utmParam("utm_content"),
  term: utmParam("utm_term"),
});
export type UtmParams = z.infer<typeof UtmParamsSchema>;

/** Click ids de anuncios que D3 usa para clasificar (`gclid` → Google Ads, `ttclid` → TikTok Ads). */
export const CLICK_ID_KINDS = ["gclid", "ttclid"] as const;
export const ClickIdKindSchema = z.enum(CLICK_ID_KINDS, "El tipo de click id no es válido");
export type ClickIdKind = z.infer<typeof ClickIdKindSchema>;

const HOSTNAME =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** Host del referrer, sin esquema, puerto, ruta ni query (`google.com`, no `https://google.com/search?q=…`). */
export const ReferrerHostSchema = z
  .string("El referrer debe ser un texto")
  .trim()
  .toLowerCase()
  .refine((v) => HOSTNAME.test(v), "El referrer debe ser solo el dominio (sin ruta ni parámetros)");
export type ReferrerHost = z.infer<typeof ReferrerHostSchema>;

export const TrafficSignalsSchema = z.strictObject({
  utm: UtmParamsSchema.optional(),
  clickId: ClickIdKindSchema.optional(),
  referrerHost: ReferrerHostSchema.optional(),
});
export type TrafficSignals = z.infer<typeof TrafficSignalsSchema>;
