"use server";

import { AlertDtoSchema, type AlertDto } from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/management/leases/types/action-result";

const Id = z.uuid();

/** `POST /management/alerts/:id/dismiss`: descarta una alerta (reaparece solo si la gravedad sube). La API decide el rol. */
export async function dismissAlertAction(alertId: string): Promise<ActionResult<AlertDto>> {
  if (!Id.safeParse(alertId).success) return invalidInput();
  return callAction(`/management/alerts/${alertId}/dismiss`, {
    method: "POST",
    schema: AlertDtoSchema,
  });
}
