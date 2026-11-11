import { z } from "zod";

/** Origen del error registrado en ErrorLog (arquitectura.md, "Registro de errores nativo"). */
export const ERROR_SOURCES = ["api", "site", "panel"] as const;
export const ErrorSourceSchema = z.enum(ERROR_SOURCES, "El origen del error no es válido");
export type ErrorSource = z.infer<typeof ErrorSourceSchema>;
