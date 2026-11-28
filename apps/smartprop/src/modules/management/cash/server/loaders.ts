import "server-only";
import {
  CashAccountListDtoSchema,
  CashMovementListDtoSchema,
  type CashAccountListDto,
  type CashMovementListDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lecturas de G10. Solo dueño y administrador: para un agente la API responde 403 y la pantalla lo explica. */

export function loadCashAccounts(returnTo: string): Promise<Loaded<CashAccountListDto>> {
  return load(() =>
    authedRequest("/management/cash-accounts", {
      schema: CashAccountListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadCashMovements(
  accountId: string,
  queryString: string,
  returnTo: string,
): Promise<Loaded<CashMovementListDto>> {
  return load(() =>
    authedRequest(`/management/cash-accounts/${accountId}/movements${queryString}`, {
      schema: CashMovementListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
