import { z } from "zod";

/** Dispositivo del visitante (dimensión de `MetricSummary`, D3). Lo deriva la API del user-agent. */
export const DEVICE_TYPES = ["mobile", "tablet", "desktop"] as const;
export const DeviceTypeSchema = z.enum(DEVICE_TYPES, "El dispositivo no es válido");
export type DeviceType = z.infer<typeof DeviceTypeSchema>;
