import { z } from "zod";
import { ErrorCodeSchema } from "../enums/error-code.enum.js";

/** Detalle de un error de validación por campo (`field` usa notación con puntos: `address.street`). */
export const FieldErrorSchema = z.object({
  field: z.string(),
  message: z.string(),
  /** Código estable por campo (opcional, expand de M3-01): p. ej. `PRICE_REQUIRED` en `PUBLISH_VALIDATION_FAILED`. */
  code: z.string().optional(),
});
export type FieldError = z.infer<typeof FieldErrorSchema>;

/** Respuesta exitosa: `{ status: 'success', data, message? }`. */
export const apiSuccessSchema = <T extends z.ZodType>(dataSchema: T) =>
  z.object({
    status: z.literal("success"),
    data: dataSchema,
    message: z.string().optional(),
  });

export type ApiSuccess<T> = {
  status: "success";
  data: T;
  message?: string;
};

/** Error del cliente (4xx): `{ status: 'fail', message, code?, errors? }`. */
export const ApiFailSchema = z.object({
  status: z.literal("fail"),
  message: z.string(),
  code: ErrorCodeSchema.optional(),
  errors: z.array(FieldErrorSchema).optional(),
});
export type ApiFail = z.infer<typeof ApiFailSchema>;

/** Error del servidor (5xx): `{ status: 'error', message, code? }`. Sin detalles internos. */
export const ApiErrorSchema = z.object({
  status: z.literal("error"),
  message: z.string(),
  code: ErrorCodeSchema.optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Cualquier respuesta de error de la API. */
export const ApiErrorResponseSchema = z.discriminatedUnion("status", [
  ApiFailSchema,
  ApiErrorSchema,
]);
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
