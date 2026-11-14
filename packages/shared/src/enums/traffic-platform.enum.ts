import { z } from "zod";

/**
 * Plataforma de origen del tráfico (D3, segundo nivel). D3 deja la lista abierta ("…"): estos son los valores
 * que nombra, más `other` para un origen que no está en la lista (ver el informe de M6-01). Agregar una
 * plataforma es *expand*: una migración chica del `CHECK`.
 */
export const TRAFFIC_PLATFORMS = [
  "google",
  "bing",
  "instagram",
  "facebook",
  "tiktok",
  "chatgpt",
  "perplexity",
  "gemini",
  "copilot",
  "claude",
  "whatsapp",
  "other",
] as const;
export const TrafficPlatformSchema = z.enum(TRAFFIC_PLATFORMS, "La plataforma no es válida");
export type TrafficPlatform = z.infer<typeof TrafficPlatformSchema>;
