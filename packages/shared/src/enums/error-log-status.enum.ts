import { z } from "zod";

/** Estado de un error agrupado por fingerprint (arquitectura.md, "Registro de errores nativo"). */
export const ERROR_LOG_STATUSES = ["open", "resolved"] as const;
export const ErrorLogStatusSchema = z.enum(ERROR_LOG_STATUSES, "El estado del error no es válido");
export type ErrorLogStatus = z.infer<typeof ErrorLogStatusSchema>;
