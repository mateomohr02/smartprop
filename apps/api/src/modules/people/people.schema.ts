import { paginationShape, searchTextSchema } from "@smartprop/shared";
import { z } from "zod";

/**
 * `GET /properties/managed?q&page&pageSize&order`. El contrato de `packages/shared` define el DTO de la respuesta pero no la
 * entrada: se arma con los mismos bloques que las demas listas del panel. Pendiente de mover a `packages/shared` (lo decide el
 * orquestador).
 */
export const ManagedPropertyListQuerySchema = z.object({
  q: searchTextSchema,
  ...paginationShape,
});
export type ManagedPropertyListQuery = z.infer<typeof ManagedPropertyListQuerySchema>;
