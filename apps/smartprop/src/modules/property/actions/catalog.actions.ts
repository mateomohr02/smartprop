"use server";

import {
  CreateNeighborhoodResponseSchema,
  CreateNeighborhoodSchema,
  LocationSearchQuerySchema,
  LocationSearchResultDtoSchema,
  type CreateNeighborhoodResponse,
  type LocationSearchResultDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const SearchInputSchema = LocationSearchQuerySchema.pick({ q: true, kind: true }).extend({
  limit: z.number().int().min(1).max(50).optional(),
});

/** `GET /catalog/locations`: busca localidades o barrios del catalogo global (D9). */
export async function searchLocationsAction(
  input: unknown,
): Promise<ActionResult<LocationSearchResultDto[]>> {
  const parsed = SearchInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  const query = new URLSearchParams({ q: parsed.data.q });
  if (parsed.data.kind) query.set("kind", parsed.data.kind);
  if (parsed.data.limit) query.set("limit", String(parsed.data.limit));
  return callAction(`/catalog/locations?${query.toString()}`, {
    schema: z.array(LocationSearchResultDtoSchema),
  });
}

/** `POST /catalog/neighborhoods`: propone un barrio nuevo; queda en revision y se puede usar de inmediato (D9). */
export async function createNeighborhoodAction(
  input: unknown,
): Promise<ActionResult<CreateNeighborhoodResponse>> {
  const parsed = CreateNeighborhoodSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/catalog/neighborhoods", {
    method: "POST",
    body: parsed.data,
    schema: CreateNeighborhoodResponseSchema,
  });
}
