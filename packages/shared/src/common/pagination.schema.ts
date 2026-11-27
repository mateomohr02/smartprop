import { z } from "zod";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../inventory/limits.js";
import { CONTROL_CHARS } from "./text.schema.js";

/**
 * Tope de `page`: con `pageSize <= MAX_PAGE_SIZE` el `OFFSET` queda acotado (un `page` enorme no llega a la base como un
 * `OFFSET` fuera de rango de `bigint`, que seria un 500).
 */
export const MAX_PAGE = 100_000;

/** Paginación por URL: llega como texto, por eso `coerce`. Lo comparten los listados del panel. */
export const paginationShape = {
  page: z.coerce
    .number("La página debe ser un número")
    .int("La página debe ser un entero")
    .min(1, "La página mínima es 1")
    .max(MAX_PAGE, `La página máxima es ${MAX_PAGE}`)
    .default(1),
  pageSize: z.coerce
    .number("El tamaño de página debe ser un número")
    .int("El tamaño de página debe ser un entero")
    .min(1, "El tamaño mínimo de página es 1")
    .max(MAX_PAGE_SIZE, `El tamaño máximo de página es ${MAX_PAGE_SIZE}`)
    .default(DEFAULT_PAGE_SIZE),
  order: z.enum(["asc", "desc"], "El orden no es válido").default("desc"),
};

/** Búsqueda de texto: se normaliza y acota; la tolerancia a acentos la resuelve la base. */
export const searchTextSchema = z
  .string("La búsqueda debe ser texto")
  .trim()
  .max(80, "La búsqueda no puede superar los 80 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "La búsqueda contiene caracteres no permitidos")
  .transform((v) => (v === "" ? undefined : v))
  .optional();

/** Booleano de una query string (`?unseen=true`). */
export const queryBoolean = (label: string) =>
  z
    .enum(["true", "false"], `${label} no es válido`)
    .transform((v) => v === "true")
    .optional();
