import { z } from "zod";

export const OUTBOX_JOB_STATUSES = ["pending", "done", "failed"] as const;
export const OutboxJobStatusSchema = z.enum(OUTBOX_JOB_STATUSES, "El estado del job no es válido");
export type OutboxJobStatus = z.infer<typeof OutboxJobStatusSchema>;
