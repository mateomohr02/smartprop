import "server-only";
import {
  OwnerPendingDtoSchema,
  SettlementDetailDtoSchema,
  SettlementListDtoSchema,
  type ManagementCurrency,
  type OwnerPendingDto,
  type SettlementDetailDto,
  type SettlementListDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/**
 * Lecturas de G8 (Server Components). Solo dueño y administrador: para un agente la API responde 403 y la pantalla lo explica.
 * El fallo vuelve como valor para que la pantalla muestre el estado que corresponde.
 */

const BASE = "/management";

export function loadSettlements(
  queryString: string,
  returnTo: string,
): Promise<Loaded<SettlementListDto>> {
  return load(() =>
    authedRequest(`${BASE}/settlements${queryString}`, {
      schema: SettlementListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadSettlement(id: string, returnTo: string): Promise<Loaded<SettlementDetailDto>> {
  return load(() =>
    authedRequest(`${BASE}/settlements/${id}`, {
      schema: SettlementDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** `GET /management/owners/:personId/pending?currency&cutoffDate`. */
export function loadOwnerPending(
  personId: string,
  currency: ManagementCurrency,
  cutoffDate: string,
  returnTo: string,
): Promise<Loaded<OwnerPendingDto>> {
  const params = new URLSearchParams({ currency, cutoffDate });
  return load(() =>
    authedRequest(`${BASE}/owners/${personId}/pending?${params.toString()}`, {
      schema: OwnerPendingDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
