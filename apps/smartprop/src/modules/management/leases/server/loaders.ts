import "server-only";
import {
  DocumentListDtoSchema,
  LeaseContractDetailDtoSchema,
  LeaseContractListDtoSchema,
  type DocumentListDto,
  type LeaseContractDetailDto,
  type LeaseContractListDto,
} from "@smartprop/shared";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";
import { CashAccountOptionSchema, type CashAccountOption } from "../types/cash-account";

/**
 * Lecturas de G4 y G5 (Server Components). La sesion vive en cookies httpOnly y la API decide el tenant y los
 * permisos. Una sesion vencida o un panel bloqueado por falta de pago redirigen (siguen de largo); los errores de la
 * API vuelven como valor para que la pantalla muestre el estado que corresponde.
 */

export type Loaded<T> =
  | { ok: true; data: T }
  | { ok: false; statusCode: number; code: string | undefined; locked: boolean };

async function load<T>(read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        statusCode: error.statusCode,
        code: error.code,
        // 403 FEATURE_NOT_AVAILABLE: el plan no incluye la gestion (bloqueado por plan).
        locked: error.code === "FEATURE_NOT_AVAILABLE",
      };
    }
    throw error;
  }
}

export function loadLeases(
  queryString: string,
  returnTo: string,
): Promise<Loaded<LeaseContractListDto>> {
  return load(() =>
    authedRequest(`/management/contracts${queryString}`, {
      schema: LeaseContractListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadLease(id: string, returnTo: string): Promise<Loaded<LeaseContractDetailDto>> {
  return load(() =>
    authedRequest(`/management/contracts/${id}`, {
      schema: LeaseContractDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** Documentos de un contrato (`GET /management/documents`). Para el agente la API devuelve solo los de tipo contrato. */
export function loadLeaseDocuments(
  leaseId: string,
  returnTo: string,
): Promise<Loaded<DocumentListDto>> {
  return load(() =>
    authedRequest(`/management/documents?ownerType=lease_contract&ownerId=${leaseId}`, {
      schema: DocumentListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadCashAccounts(returnTo: string): Promise<Loaded<CashAccountOption[]>> {
  return load(() =>
    authedRequest("/management/cash-accounts", {
      schema: z.array(CashAccountOptionSchema),
      context: "render",
      returnTo,
    }),
  );
}
