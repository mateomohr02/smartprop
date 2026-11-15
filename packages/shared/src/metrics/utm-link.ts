import { z } from "zod";
import { blankToUndefined } from "../common/text.schema.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";

/**
 * Generador de links con UTM (D3, P7, UC-10, `POST /utm-links`). Es lo que permite medir el orgánico de las
 * redes: sin UTM, la app de Instagram o TikTok suele borrar el referrer y la visita aparece como `direct`.
 * Cada lugar de compartir fija `utm_source` / `utm_medium` (/ `utm_content`) de modo que `classifyTraffic`
 * los clasifique en el canal y la plataforma correctos (MET-03).
 */
export const UTM_PLACEMENTS = [
  "instagram_bio",
  "instagram_story",
  "tiktok",
  "whatsapp_status",
  "email",
] as const;
export const UtmPlacementSchema = z.enum(UTM_PLACEMENTS, "El lugar donde se comparte no es válido");
export type UtmPlacement = z.infer<typeof UtmPlacementSchema>;

/** Texto de cada opción de "¿Dónde lo vas a compartir?" (P7). */
export const UTM_PLACEMENT_LABELS: Readonly<Record<UtmPlacement, string>> = {
  instagram_bio: "Bio de Instagram",
  instagram_story: "Historia de Instagram",
  tiktok: "TikTok",
  whatsapp_status: "Estado de WhatsApp",
  email: "Email",
};

interface PlacementParams {
  source: string;
  medium: string;
  content?: string;
}

export const UTM_PLACEMENT_PARAMS: Readonly<Record<UtmPlacement, PlacementParams>> = {
  instagram_bio: { source: "instagram", medium: "social", content: "bio" },
  instagram_story: { source: "instagram", medium: "social", content: "story" },
  tiktok: { source: "tiktok", medium: "social" },
  whatsapp_status: { source: "whatsapp", medium: "messaging", content: "status" },
  email: { source: "email", medium: "email" },
};

/**
 * Campaña (`utm_campaign`) del GENERADOR del panel: minúsculas, números, guiones y guión bajo (ej. `loteo-norte`),
 * empieza con letra o número, hasta 64. Es deliberadamente más estricta que la regla del EVENTO
 * (`UTM_PARAM_REGEX`: `^[A-Za-z0-9_.~ -]{1,100}$`), que acepta lo que el visitante traiga de cualquier link
 * externo (mayúsculas, `.`, `~`, espacios). Coherencia: todo lo que el generador produce cumple la regla del
 * evento (es un subconjunto), así que un link propio nunca se descarta al medirlo; no al revés.
 */
export const UTM_CAMPAIGN_MAX = 64;
export const UtmCampaignSchema = z
  .string("La campaña debe ser un texto")
  .trim()
  .toLowerCase()
  .regex(
    new RegExp(`^[a-z0-9][a-z0-9_-]{0,${UTM_CAMPAIGN_MAX - 1}}$`),
    `La campaña solo admite letras, números, guiones y guión bajo (hasta ${UTM_CAMPAIGN_MAX} caracteres)`,
  );

/**
 * Destino del link: la home del sitio o una publicación. (Las notas del blog se suman con *expand* cuando
 * llegue M7.)
 */
export const UtmDestinationSchema = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("home") }),
    z.object({ kind: z.literal("listing"), listingId: z.uuid("La publicación no es válida") }),
  ],
  "El destino no es válido",
);
export type UtmDestination = z.infer<typeof UtmDestinationSchema>;

export const UtmLinkRequestSchema = z.object({
  destination: UtmDestinationSchema,
  placement: UtmPlacementSchema,
  campaign: z.preprocess(blankToUndefined, UtmCampaignSchema.optional()),
});
export type UtmLinkRequest = z.infer<typeof UtmLinkRequestSchema>;

/** Link listo para pegar. La API lo arma con el dominio del tenant y la URL de la publicación. */
export const UtmLinkResponseDataSchema = z.object({ url: z.url("El link no es válido") });
export const UtmLinkResponseSchema = apiSuccessSchema(UtmLinkResponseDataSchema);
export type UtmLinkResponse = z.infer<typeof UtmLinkResponseSchema>;

/** Parámetros UTM de un lugar de compartir y una campaña opcional, en el orden en que van en la URL. */
export function buildUtmParams(
  placement: UtmPlacement,
  campaign?: string,
): Array<readonly [string, string]> {
  const p = UTM_PLACEMENT_PARAMS[placement];
  const params: Array<readonly [string, string]> = [
    ["utm_source", p.source],
    ["utm_medium", p.medium],
  ];
  if (campaign !== undefined && campaign !== "") params.push(["utm_campaign", campaign]);
  if (p.content !== undefined) params.push(["utm_content", p.content]);
  return params;
}

/**
 * Agrega los parámetros a una URL conservando su query y su `#fragmento`. Los parámetros UTM que la URL ya
 * traía se reemplazan (un link no puede llevar dos `utm_source`). Sin `URL`: el paquete no asume DOM ni Node.
 */
export function appendUtmParams(
  url: string,
  params: ReadonlyArray<readonly [string, string]>,
): string {
  const hashAt = url.indexOf("#");
  const hash = hashAt === -1 ? "" : url.slice(hashAt);
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const base = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const existing = queryAt === -1 ? [] : beforeHash.slice(queryAt + 1).split("&");
  const kept = existing.filter((pair) => pair !== "" && !pair.toLowerCase().startsWith("utm_"));
  const added = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  const query = [...kept, ...added].join("&");
  return `${base}${query === "" ? "" : `?${query}`}${hash}`;
}
