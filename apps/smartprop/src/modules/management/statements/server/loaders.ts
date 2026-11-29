import "server-only";
import {
  LesseeStatementDtoSchema,
  OwnerStatementDtoSchema,
  type LesseeStatementDto,
  type OwnerStatementDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/**
 * Lecturas de G11 (cuentas corrientes). La del inquilino la ven dueño, administrador y agente; la del propietario,
 * solo dueño y administrador (la API responde 403 al agente y la pantalla lo explica).
 */

export function loadLesseeStatement(
  contractId: string,
  queryString: string,
  returnTo: string,
): Promise<Loaded<LesseeStatementDto>> {
  return load(() =>
    authedRequest(`/management/ledger/statements/lessee/${contractId}${queryString}`, {
      schema: LesseeStatementDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadOwnerStatement(
  personId: string,
  queryString: string,
  returnTo: string,
): Promise<Loaded<OwnerStatementDto>> {
  return load(() =>
    authedRequest(`/management/ledger/statements/owner/${personId}${queryString}`, {
      schema: OwnerStatementDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
