import { z } from "zod";

export const OUTBOX_JOB_TYPES = ["email", "revalidate", "admin_alert"] as const;
export const OutboxJobTypeSchema = z.enum(OUTBOX_JOB_TYPES, "El tipo de job no es válido");
export type OutboxJobType = z.infer<typeof OutboxJobTypeSchema>;
