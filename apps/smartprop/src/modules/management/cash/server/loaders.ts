import "server-only";
import {
  CashAccountListDtoSchema,
  CashMovementListDtoSchema,
  CashTransferListDtoSchema,
  CoverageDtoSchema,
  type CashAccountListDto,
  type CashMovementListDto,
  type CashTransferListDto,
  type CoverageDto,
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

/** Traspasos entre cajas (`GET /management/cash/transfers`), con filtro de fechas y pagina. Dueño y administrador. */
export function loadCashTransfers(
  queryString: string,
  returnTo: string,
): Promise<Loaded<CashTransferListDto>> {
  return load(() =>
    authedRequest(`/management/cash/transfers${queryString}`, {
      schema: CashTransferListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** Cobertura de los fondos de terceros por moneda (`GET /management/cash/coverage`). */
export function loadCoverage(returnTo: string): Promise<Loaded<CoverageDto>> {
  return load(() =>
    authedRequest("/management/cash/coverage", {
      schema: CoverageDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
