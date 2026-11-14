import { z } from "zod";

/** Canal de origen del tráfico (D3, primer nivel de la atribución). */
export const TRAFFIC_CHANNELS = [
  "organic_search",
  "paid_search",
  "organic_social",
  "paid_social",
  "ai_assistant",
  "referral",
  "email",
  "messaging",
  "direct",
] as const;
export const TrafficChannelSchema = z.enum(TRAFFIC_CHANNELS, "El canal no es válido");
export type TrafficChannel = z.infer<typeof TrafficChannelSchema>;
