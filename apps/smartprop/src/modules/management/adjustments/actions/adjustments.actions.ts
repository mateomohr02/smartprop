"use server";

import {
  AdjustmentApplySchema,
  AdjustmentSkipSchema,
  RentAdjustmentDetailDtoSchema,
  type RentAdjustmentDetailDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/management/leases/types/action-result";

const Id = z.uuid();
const BASE = "/management/adjustments";

/**
 * `POST /management/adjustments/:id/apply`. Dos formas excluyentes: con los niveles de indice que se vieron en la vista
 * previa (`expected*IndexE6`: si cambiaron, la API responde 409 `INDEX_CHANGED`) o con un monto manual y su nota. Una baja
 * lleva `acknowledgeDecrease: true`. La API decide el rol y el orden; ocultar el boton no es un control.
 */
export async function applyAdjustmentAction(
  adjustmentId: string,
  input: unknown,
): Promise<ActionResult<RentAdjustmentDetailDto>> {
  const parsed = AdjustmentApplySchema.safeParse(input);
  if (!Id.safeParse(adjustmentId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${adjustmentId}/apply`, {
    method: "POST",
    body: parsed.data,
    schema: RentAdjustmentDetailDtoSchema,
  });
}

/** `POST /management/adjustments/:id/skip`: omitir con motivo (el alquiler no cambia). */
export async function skipAdjustmentAction(
  adjustmentId: string,
  input: unknown,
): Promise<ActionResult<RentAdjustmentDetailDto>> {
  const parsed = AdjustmentSkipSchema.safeParse(input);
  if (!Id.safeParse(adjustmentId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${adjustmentId}/skip`, {
    method: "POST",
    body: parsed.data,
    schema: RentAdjustmentDetailDtoSchema,
  });
}

/** `POST /management/adjustments/:id/revert`: revierte un ajuste aplicado cuya cuota no se emitio. */
export async function revertAdjustmentAction(
  adjustmentId: string,
): Promise<ActionResult<RentAdjustmentDetailDto>> {
  if (!Id.safeParse(adjustmentId).success) return invalidInput();
  return callAction(`${BASE}/${adjustmentId}/revert`, {
    method: "POST",
    schema: RentAdjustmentDetailDtoSchema,
  });
}
