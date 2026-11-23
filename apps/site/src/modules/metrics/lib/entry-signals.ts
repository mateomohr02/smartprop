/**
 * Senales de trafico de la pagina de ENTRADA (D3, "Atribucion"): UTM, el TIPO de click id y el host del referrer.
 * Sin storage ni cookies: solo la URL y el referrer de la carga actual. Las comparten el beacon (`page_view` de
 * entrada) y el formulario de contacto (`attribution`). Corre en el navegador: sin dependencias.
 *
 * Privacidad (como `TrafficSignalsSchema`): nunca el valor de un click id, ni la URL completa, ni la ruta o la
 * query del referrer; solo el dominio.
 */
export interface EntrySignals {
  utm?: Partial<Record<"source" | "medium" | "campaign" | "content" | "term", string>>;
  clickId?: "gclid" | "ttclid";
  referrerHost?: string;
}

const UTM_KEYS = ["source", "medium", "campaign", "content", "term"] as const;
const UTM_MAX = 100;
// Caracteres de control: no pasan el schema compartido y no tienen sentido en una etiqueta de marketing.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const HOSTNAME =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

function cleanUtm(value: string | null): string | undefined {
  const text = value?.trim();
  if (!text || text.length > UTM_MAX || CONTROL_CHARS.test(text)) return undefined;
  return text;
}

function referrerHostOf(referrer: string, ownHostname: string): string | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    if (!HOSTNAME.test(host) || host === ownHostname.toLowerCase()) return undefined;
    return host;
  } catch {
    return undefined;
  }
}

/**
 * Senales de la carga actual. Devuelve:
 *  - `undefined` si NO es una entrada: llego desde una pagina del propio sitio y la URL no trae UTM ni click id
 *    (no hay nada que atribuir; el origen real ya se informo en la pagina de entrada);
 *  - `{}` si es una entrada directa (sin referrer externo, UTM ni click id);
 *  - las senales que haya, si no.
 */
export function readEntrySignals(input: {
  search: string;
  referrer: string;
  hostname: string;
}): EntrySignals | undefined {
  const params = new URLSearchParams(input.search);
  const signals: EntrySignals = {};

  const utm: NonNullable<EntrySignals["utm"]> = {};
  for (const key of UTM_KEYS) {
    const value = cleanUtm(params.get(`utm_${key}`));
    if (value !== undefined) utm[key] = value;
  }
  if (Object.keys(utm).length > 0) signals.utm = utm;

  if (params.has("gclid")) signals.clickId = "gclid";
  else if (params.has("ttclid")) signals.clickId = "ttclid";

  const referrerHost = referrerHostOf(input.referrer, input.hostname);
  if (referrerHost !== undefined) signals.referrerHost = referrerHost;

  // Llego desde una pagina del propio sitio y la URL no trae UTM ni click id: no es una entrada.
  if (Object.keys(signals).length === 0 && isOwnReferrer(input.referrer, input.hostname)) {
    return undefined;
  }
  return signals;
}

function isOwnReferrer(referrer: string, ownHostname: string): boolean {
  if (!referrer) return false;
  try {
    return new URL(referrer).hostname.toLowerCase() === ownHostname.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * D33: ¿este `page_view` es la ENTRADA de una visita? Solo si es la primera pagina de la carga del documento (las
 * navegaciones del lado del cliente de Next no lo son), la carga no es una recarga ni un atras/adelante
 * (`PerformanceNavigationTiming.type`) y el `referrer` esta vacio o es de otro sitio. Sin cookies ni storage: todo sale
 * de la carga actual. Un `referrer` que no se puede leer cuenta como externo (no es el mismo sitio).
 */
export function isEntryVisit(input: {
  /** `true` solo para la primera pagina que el beacon ve en esta carga del documento. */
  initialPage: boolean;
  referrer: string;
  hostname: string;
  /** `PerformanceNavigationTiming.type` (`navigate`, `reload`, `back_forward`, `prerender`) o `undefined`. */
  navigationType: string | undefined;
}): boolean {
  if (!input.initialPage) return false;
  if (input.navigationType === "reload" || input.navigationType === "back_forward") return false;
  return !isOwnReferrer(input.referrer, input.hostname);
}
