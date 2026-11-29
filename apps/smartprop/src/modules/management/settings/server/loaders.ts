import "server-only";
import { ManagementSettingsDtoSchema, type ManagementSettingsDto } from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lectura de G15. La leen dueño y admin; escribe solo el dueño (la API decide). Un agente recibe 403. */
export function loadSettings(returnTo: string): Promise<Loaded<ManagementSettingsDto>> {
  return load(() =>
    authedRequest("/management/settings", {
      schema: ManagementSettingsDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
