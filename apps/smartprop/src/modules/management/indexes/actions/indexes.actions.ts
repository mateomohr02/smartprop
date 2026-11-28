"use server";

import {
  AdminIndexValueDtoSchema,
  IndexValueParamSchema,
  IndexValueUpsertSchema,
  type AdminIndexValueDto,
} from "@smartprop/shared";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/admin/types/action-result";

/**
 * `PUT /admin/indexes/:series/:valueDate`: alta o correccion manual (B5, L16-04). La serie y la fecha van en la
 * RUTA y el cuerpo lleva solo el nivel (`valueE6`); la API fija el origen `manual` y quien lo cargo. Se vuelve a
 * validar aca con los schemas compartidos: el navegador no es confiable.
 */
export async function saveIndexValueAction(
  series: string,
  valueDate: string,
  input: unknown,
): Promise<ActionResult<AdminIndexValueDto>> {
  const params = IndexValueParamSchema.safeParse({ series, valueDate });
  const body = IndexValueUpsertSchema.safeParse(input);
  if (!params.success || !body.success) return invalidInput();
  return callAction(`/admin/indexes/${params.data.series}/${params.data.valueDate}`, {
    method: "PUT",
    body: body.data,
    schema: AdminIndexValueDtoSchema,
  });
}

export type SaveIndexValueAction = typeof saveIndexValueAction;
