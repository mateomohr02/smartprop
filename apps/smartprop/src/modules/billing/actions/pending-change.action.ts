"use server";

import { callAction } from "@/lib/api/server/action-call";
import {
  CancelPendingChangeResultSchema,
  type CancelPendingChangeResult,
} from "../schemas/pending-change.schema";
import type { ActionResult } from "../types/action-result";

/**
 * `DELETE /billing/pending-change`: cancela el prorrateo pendiente (su link deja de valer) o el cambio programado.
 * No lleva cuerpo: que cambio se cancela y de que inmobiliaria lo decide la API con la sesion. 404 = no hay nada
 * pendiente (la UI lo toma como un estado, no como un error).
 */
export async function cancelPendingChangeAction(): Promise<
  ActionResult<CancelPendingChangeResult>
> {
  return callAction("/billing/pending-change", {
    method: "DELETE",
    schema: CancelPendingChangeResultSchema,
  });
}
