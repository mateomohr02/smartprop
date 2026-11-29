import "server-only";
import {
  ActiveContractsReportDtoSchema,
  DelinquencyReportDtoSchema,
  type ActiveContractsReportDto,
  type DelinquencyReportDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lecturas de G13. Solo dueño y administrador: para un agente la API responde 403 y la pantalla lo explica. */

export function loadDelinquency(
  queryString: string,
  returnTo: string,
): Promise<Loaded<DelinquencyReportDto>> {
  return load(() =>
    authedRequest(`/management/reports/delinquency${queryString}`, {
      schema: DelinquencyReportDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadActiveContracts(
  queryString: string,
  returnTo: string,
): Promise<Loaded<ActiveContractsReportDto>> {
  return load(() =>
    authedRequest(`/management/reports/active-contracts${queryString}`, {
      schema: ActiveContractsReportDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
