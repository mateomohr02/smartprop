import { z } from "zod";

/**
 * Respuesta de `DELETE /billing/pending-change`. `packages/shared` no tiene un DTO para esta respuesta (hueco de
 * contrato, ver el informe): se valida aca, en la forma que documenta el README de la API.
 */
export const CancelPendingChangeResultSchema = z.object({
  canceled: z.enum(["proration", "subscription"]),
});
export type CancelPendingChangeResult = z.infer<typeof CancelPendingChangeResultSchema>;
