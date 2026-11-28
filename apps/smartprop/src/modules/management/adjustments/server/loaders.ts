import "server-only";
import {
  RentAdjustmentDetailDtoSchema,
  RentAdjustmentListDtoSchema,
  type RentAdjustmentDetailDto,
  type RentAdjustmentListDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lecturas de los ajustes (G7). Solo dueño y admin: para un agente la API responde 403 y la pantalla lo explica. */

export function loadAdjustments(
  queryString: string,
  returnTo: string,
): Promise<Loaded<RentAdjustmentListDto>> {
  return load(() =>
    authedRequest(`/management/adjustments${queryString}`, {
      schema: RentAdjustmentListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadAdjustment(
  id: string,
  returnTo: string,
): Promise<Loaded<RentAdjustmentDetailDto>> {
  return load(() =>
    authedRequest(`/management/adjustments/${id}`, {
      schema: RentAdjustmentDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
