import "server-only";
import { ManagementOverviewDtoSchema, type ManagementOverviewDto } from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lectura de G1. Solo dueño y admin: para un agente la API responde 403 y la pantalla lo explica. */
export function loadOverview(returnTo: string): Promise<Loaded<ManagementOverviewDto>> {
  return load(() =>
    authedRequest("/management/overview", {
      schema: ManagementOverviewDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
