import type { TrafficSignals } from "../common/traffic-signals.schema.js";
import type { TrafficChannel } from "../enums/traffic-channel.enum.js";
import type { TrafficPlatform } from "../enums/traffic-platform.enum.js";

/**
 * Clasificación del origen del tráfico (D3, "Atribución"). Función pura que usa la API al ingresar un evento
 * (L05) y al guardar la atribución de un lead (L03). Orden de D3:
 *   1) UTM  →  2) click ids (`gclid` → Google Ads, `ttclid` → TikTok Ads)  →  3) referrer (dominio → plataforma)
 *   →  4) `direct`.
 *
 * Las tablas de abajo (vocabulario de `utm_medium`, dominios de referrer) amplían los ejemplos de D3, que
 * deja la lista abierta; son datos, se amplían sin cambiar la regla (ver el informe de M6-01).
 */
export interface TrafficClassification {
  channel: TrafficChannel;
  /** `null` cuando el origen no tiene plataforma (directo, email). */
  platform: TrafficPlatform | null;
  /** `utm_campaign` en minúsculas, o `null`. Se conserva aunque el canal salga del referrer. */
  campaign: string | null;
}

export interface ClassifyOptions {
  /**
   * Hosts propios del sitio (dominio del tenant): un referrer interno no es un origen. Se compara sin `www.`.
   */
  ownHosts?: readonly string[];
}

const AI_PLATFORMS: ReadonlySet<TrafficPlatform> = new Set([
  "chatgpt",
  "perplexity",
  "gemini",
  "copilot",
  "claude",
]);
const SOCIAL_PLATFORMS: ReadonlySet<TrafficPlatform> = new Set(["instagram", "facebook", "tiktok"]);
const SEARCH_PLATFORMS: ReadonlySet<TrafficPlatform> = new Set(["google", "bing"]);

/** `utm_source` normalizado → plataforma (`null` = origen sin plataforma, como el email). */
const SOURCE_ALIASES: Readonly<Record<string, TrafficPlatform | null>> = {
  google: "google",
  bing: "bing",
  instagram: "instagram",
  ig: "instagram",
  facebook: "facebook",
  fb: "facebook",
  tiktok: "tiktok",
  chatgpt: "chatgpt",
  openai: "chatgpt",
  perplexity: "perplexity",
  gemini: "gemini",
  copilot: "copilot",
  claude: "claude",
  whatsapp: "whatsapp",
  wa: "whatsapp",
  email: null,
  mail: null,
  newsletter: null,
};

const TLD_LABELS = new Set(["com", "ai", "ar", "br", "org", "net", "io", "co", "me", "app"]);

/** `chatgpt.com` → `chatgpt`, `l.instagram.com` → `instagram`, `Google` → `google`. */
function normalizeSource(raw: string): string {
  const labels = raw
    .trim()
    .toLowerCase()
    .split(".")
    .filter((l) => l !== "" && l !== "www");
  while (labels.length > 1 && TLD_LABELS.has(labels[labels.length - 1]!)) labels.pop();
  return labels[labels.length - 1] ?? "";
}

const MEDIUM = {
  paidSearch: /^(paid[-_ ]?search|sem|cpc|ppc)$/,
  paidSocial: /^(paid[-_ ]?social|social[-_ ]?paid|paidsocial)$/,
  paid: /^(paid|cpc|ppc)$/,
  social: /^(social|social[-_ ]?media|social[-_ ]?network|organic[-_ ]?social)$/,
  organicSearch: /^(organic|organic[-_ ]?search|seo)$/,
  email: /^(e-?mail|newsletter)$/,
  messaging: /^(messaging|whatsapp|chat|sms)$/,
  referral: /^referral$/,
  ai: /^(ai|ai[-_ ]?assistant|llm)$/,
} as const;

function channelFromUtm(
  platform: TrafficPlatform | null,
  source: string,
  mediumRaw: string | undefined,
): TrafficChannel {
  const medium = (mediumRaw ?? "").trim().toLowerCase();
  const isEmailSource = SOURCE_ALIASES[source] === null && source in SOURCE_ALIASES;
  if (MEDIUM.paidSocial.test(medium)) return "paid_social";
  if (MEDIUM.paidSearch.test(medium) && !(platform !== null && SOCIAL_PLATFORMS.has(platform))) {
    return "paid_search";
  }
  if (MEDIUM.paid.test(medium)) {
    return platform !== null && SOCIAL_PLATFORMS.has(platform) ? "paid_social" : "paid_search";
  }
  if (platform !== null && AI_PLATFORMS.has(platform)) return "ai_assistant";
  if (MEDIUM.ai.test(medium)) return "ai_assistant";
  if (MEDIUM.email.test(medium) || isEmailSource) return "email";
  if (MEDIUM.messaging.test(medium) || platform === "whatsapp") return "messaging";
  if (MEDIUM.social.test(medium)) return "organic_social";
  if (MEDIUM.organicSearch.test(medium)) return "organic_search";
  if (MEDIUM.referral.test(medium)) return "referral";
  if (platform !== null && SOCIAL_PLATFORMS.has(platform)) return "organic_social";
  if (platform !== null && SEARCH_PLATFORMS.has(platform)) return "organic_search";
  return "referral";
}

interface HostRule {
  /** Coincide con el host exacto o con cualquiera de sus subdominios. */
  host: string;
  channel: TrafficChannel;
  platform: TrafficPlatform;
}

/** De lo más específico a lo más general: `gemini.google.com` antes que `google.*`. */
const HOST_RULES: readonly HostRule[] = [
  { host: "gemini.google.com", channel: "ai_assistant", platform: "gemini" },
  { host: "copilot.microsoft.com", channel: "ai_assistant", platform: "copilot" },
  { host: "chatgpt.com", channel: "ai_assistant", platform: "chatgpt" },
  { host: "chat.openai.com", channel: "ai_assistant", platform: "chatgpt" },
  { host: "perplexity.ai", channel: "ai_assistant", platform: "perplexity" },
  { host: "claude.ai", channel: "ai_assistant", platform: "claude" },
  { host: "instagram.com", channel: "organic_social", platform: "instagram" },
  { host: "facebook.com", channel: "organic_social", platform: "facebook" },
  { host: "fb.com", channel: "organic_social", platform: "facebook" },
  { host: "tiktok.com", channel: "organic_social", platform: "tiktok" },
  { host: "wa.me", channel: "messaging", platform: "whatsapp" },
  { host: "whatsapp.com", channel: "messaging", platform: "whatsapp" },
  { host: "bing.com", channel: "organic_search", platform: "bing" },
  { host: "duckduckgo.com", channel: "organic_search", platform: "other" },
  { host: "yahoo.com", channel: "organic_search", platform: "other" },
  { host: "ecosia.org", channel: "organic_search", platform: "other" },
];

/** `google.com`, `www.google.com.ar`, `google.com.br`: el buscador, no `mail.google.com` ni `gemini.google.com`. */
const GOOGLE_SEARCH_HOST = /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/;

const hostMatches = (host: string, rule: string): boolean =>
  host === rule || host.endsWith(`.${rule}`);

const stripWww = (host: string): string => host.replace(/^www\./, "");

/** Canal y plataforma de un host de referrer, o `null` si no es uno de los conocidos. */
export function classifyReferrerHost(
  host: string,
): { channel: TrafficChannel; platform: TrafficPlatform } | null {
  const h = host.trim().toLowerCase();
  for (const rule of HOST_RULES) {
    if (hostMatches(h, rule.host)) return { channel: rule.channel, platform: rule.platform };
  }
  if (GOOGLE_SEARCH_HOST.test(h)) return { channel: "organic_search", platform: "google" };
  return null;
}

/** Clasifica las señales de una visita en canal, plataforma y campaña (D3). Nunca lanza. */
export function classifyTraffic(
  signals: TrafficSignals | undefined,
  options: ClassifyOptions = {},
): TrafficClassification {
  const utm = signals?.utm;
  const campaign = utm?.campaign?.trim().toLowerCase().slice(0, 100) || null;

  // 1) UTM: cuenta si trae origen o medio (una campaña sola no alcanza para clasificar).
  if (utm !== undefined && (utm.source !== undefined || utm.medium !== undefined)) {
    const source = normalizeSource(utm.source ?? "");
    const hasKnownSource = source in SOURCE_ALIASES;
    const platform: TrafficPlatform | null = hasKnownSource
      ? (SOURCE_ALIASES[source] ?? null)
      : source === ""
        ? null
        : "other";
    return { channel: channelFromUtm(platform, source, utm.medium), platform, campaign };
  }

  // 2) Click ids de anuncios.
  if (signals?.clickId === "gclid") {
    return { channel: "paid_search", platform: "google", campaign };
  }
  if (signals?.clickId === "ttclid") {
    return { channel: "paid_social", platform: "tiktok", campaign };
  }

  // 3) Referrer (los hosts propios no son un origen).
  const referrer = signals?.referrerHost?.trim().toLowerCase();
  if (referrer !== undefined && referrer !== "") {
    const own = (options.ownHosts ?? []).map((h) => stripWww(h.trim().toLowerCase()));
    if (!own.includes(stripWww(referrer))) {
      const known = classifyReferrerHost(referrer);
      if (known !== null) return { ...known, campaign };
      return { channel: "referral", platform: "other", campaign };
    }
  }

  // 4) Directo.
  return { channel: "direct", platform: null, campaign };
}
