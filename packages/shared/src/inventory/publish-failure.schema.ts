import { z } from "zod";
import { PublishErrorCodeSchema } from "./publishable.js";

/**
 * Cuerpo del 422 `PUBLISH_VALIDATION_FAILED` (publicar una publicación incompleta, L02). Es un `ApiFail` con
 * `errors` obligatorio y no vacío: cada elemento lleva el campo (notación con puntos), el código estable
 * (`IMAGE_REQUIRED`, `LOCALITY_REQUIRED`, `LICENSE_REQUIRED`, ...) y el mensaje en español. El panel lo usa
 * para marcar cada campo; `PublishErrorCode` es el mismo enum que usa `validatePublishable`.
 */
export const PublishValidationFailedSchema = z.object({
  status: z.literal("fail"),
  message: z.string(),
  code: z.literal("PUBLISH_VALIDATION_FAILED"),
  errors: z
    .array(
      z.object({
        field: z.string(),
        message: z.string(),
        code: PublishErrorCodeSchema,
      }),
    )
    .min(1, "Debe haber al menos un error de validación"),
});
export type PublishValidationFailed = z.infer<typeof PublishValidationFailedSchema>;
