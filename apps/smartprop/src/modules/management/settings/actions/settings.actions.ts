"use server";

import {
  ManagementSettingsDtoSchema,
  ManagementSettingsUpdateSchema,
  type ManagementSettingsDto,
} from "@smartprop/shared";
import { callAction, type CallResult } from "@/lib/api/server/action-call";

/**
 * `PUT /management/settings` (G15): edicion parcial de la configuracion de la gestion. Vuelve a validar con el schema
 * compartido (el navegador no es confiable) y llama a la API por el cliente autenticado: el tenant sale de la sesion y el
 * rol lo decide la API (solo el dueño escribe; un administrador o un agente reciben 403).
 */
export async function updateSettingsAction(
  input: unknown,
): Promise<CallResult<ManagementSettingsDto>> {
  const parsed = ManagementSettingsUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "Revisá los datos ingresados.",
      fieldErrors: parsed.error.issues.map((issue) => ({
        field: String(issue.path[0] ?? ""),
        message: issue.message,
      })),
    };
  }
  return callAction("/management/settings", {
    method: "PUT",
    body: parsed.data,
    schema: ManagementSettingsDtoSchema,
  });
}

export type UpdateSettingsAction = typeof updateSettingsAction;
