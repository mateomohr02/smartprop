import "server-only";
import {
  ContractDebtDtoSchema,
  LeasePaymentDtoSchema,
  LeasePaymentListDtoSchema,
  type ContractDebtDto,
  type LeasePaymentDto,
  type LeasePaymentListDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/**
 * Lecturas de las cobranzas (Server Components). La API decide el tenant y el rol (el agente solo lee cobros si el dueño
 * activo `agentsCanCollect`): el fallo vuelve como valor para que la pantalla muestre el estado que corresponde.
 */

export function loadPayments(
  queryString: string,
  returnTo: string,
): Promise<Loaded<LeasePaymentListDto>> {
  return load(() =>
    authedRequest(`/management/payments${queryString}`, {
      schema: LeasePaymentListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadPayment(id: string, returnTo: string): Promise<Loaded<LeasePaymentDto>> {
  return load(() =>
    authedRequest(`/management/payments/${id}`, {
      schema: LeasePaymentDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** Deuda del contrato a hoy en la inmobiliaria (sin `asOf`: la API usa su zona horaria). */
export function loadContractDebt(
  leaseId: string,
  returnTo: string,
): Promise<Loaded<ContractDebtDto>> {
  return load(() =>
    authedRequest(`/management/contracts/${leaseId}/debt`, {
      schema: ContractDebtDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
