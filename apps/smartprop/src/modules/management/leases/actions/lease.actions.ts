"use server";

import {
  ContractActivateSchema,
  ContractGuarantorsReplaceSchema,
  ContractLineTemplatesReplaceSchema,
  ContractTerminateSchema,
  DepositReceiveSchema,
  DepositReturnSchema,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeyHeaderSchema,
  LeaseContractCreateSchema,
  LeaseContractDetailDtoSchema,
  LeaseContractUpdateSchema,
  ManagedPropertyDtoSchema,
  PersonSummaryDtoSchema,
  paginatedSchema,
  type LeaseContractDetailDto,
  type ManagedPropertyDto,
  type PersonSummaryDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();
const BASE = "/management/contracts";

/**
 * `POST /management/contracts`: crea el borrador. El `tenantId` sale de la sesion; el numero lo asigna la API.
 * Se valida con el schema pero se envia lo que llego, no `parsed.data`: el schema devuelve las condiciones ya resueltas
 * (`indexLagMonths: 0` sin indice) y la API vuelve a validar el cuerpo con el mismo schema, que rechaza ese desfase.
 */
export async function createLeaseAction(
  input: unknown,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = LeaseContractCreateSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(BASE, {
    method: "POST",
    body: input,
    schema: LeaseContractDetailDtoSchema,
  });
}

/** `PUT /management/contracts/:id`: edicion parcial de un borrador. */
export async function updateLeaseAction(
  leaseId: string,
  input: unknown,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = LeaseContractUpdateSchema.safeParse(input);
  if (!Id.safeParse(leaseId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}`, {
    method: "PUT",
    body: parsed.data,
    schema: LeaseContractDetailDtoSchema,
  });
}

/** `PUT /management/contracts/:id/guarantors`: reemplaza los garantes. */
export async function replaceGuarantorsAction(
  leaseId: string,
  guarantorIds: readonly string[],
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = ContractGuarantorsReplaceSchema.safeParse({
    guarantors: guarantorIds.map((personId) => ({ personId })),
  });
  if (!Id.safeParse(leaseId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}/guarantors`, {
    method: "PUT",
    body: parsed.data,
    schema: LeaseContractDetailDtoSchema,
  });
}

/** `PUT /management/contracts/:id/line-templates`: reemplaza los cargos programados. */
export async function replaceLineTemplatesAction(
  leaseId: string,
  input: unknown,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = ContractLineTemplatesReplaceSchema.safeParse(input);
  if (!Id.safeParse(leaseId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}/line-templates`, {
    method: "PUT",
    body: parsed.data,
    schema: LeaseContractDetailDtoSchema,
  });
}

/** `DELETE /management/contracts/:id`: solo un borrador (dueño o admin). */
export async function deleteLeaseAction(leaseId: string): Promise<ActionResult<null>> {
  if (!Id.safeParse(leaseId).success) return invalidInput();
  return callAction(`${BASE}/${leaseId}`, { method: "DELETE", schema: z.null() });
}

/** `POST /management/contracts/:id/activate`. La API decide el rol: ocultar el boton no es un control. */
export async function activateLeaseAction(
  leaseId: string,
  input: unknown,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = ContractActivateSchema.safeParse(input);
  if (!Id.safeParse(leaseId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}/activate`, {
    method: "POST",
    body: parsed.data,
    schema: LeaseContractDetailDtoSchema,
  });
}

/** `POST /management/contracts/:id/terminate`. */
export async function terminateLeaseAction(
  leaseId: string,
  input: unknown,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = ContractTerminateSchema.safeParse(input);
  if (!Id.safeParse(leaseId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}/terminate`, {
    method: "POST",
    body: parsed.data,
    schema: LeaseContractDetailDtoSchema,
  });
}

/**
 * `POST /management/contracts/:id/deposit/receive`. Lleva `Idempotency-Key`: la genera la pantalla por intento de envio y
 * la reusa en los reintentos (repetir la operacion devuelve el asiento original, no crea otro).
 */
export async function receiveDepositAction(
  leaseId: string,
  input: unknown,
  idempotencyKey: string,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = DepositReceiveSchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (!Id.safeParse(leaseId).success || !parsed.success || !key.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}/deposit/receive`, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: LeaseContractDetailDtoSchema,
  });
}

/** `POST /management/contracts/:id/deposit/return`. Misma regla de `Idempotency-Key`. */
export async function returnDepositAction(
  leaseId: string,
  input: unknown,
  idempotencyKey: string,
): Promise<ActionResult<LeaseContractDetailDto>> {
  const parsed = DepositReturnSchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (!Id.safeParse(leaseId).success || !parsed.success || !key.success) return invalidInput();
  return callAction(`${BASE}/${leaseId}/deposit/return`, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: LeaseContractDetailDtoSchema,
  });
}

const QUERY_MAX = 80;

/** Busqueda de personas para elegir inquilino y garantes (`GET /management/people?q=`). */
export async function searchPeopleAction(query: string): Promise<ActionResult<PersonSummaryDto[]>> {
  const q = query.trim();
  if (q.length < 2 || q.length > QUERY_MAX) return { ok: true, data: [] };
  const result = await callAction(`/management/people?q=${encodeURIComponent(q)}&pageSize=10`, {
    schema: paginatedSchema(PersonSummaryDtoSchema),
  });
  return result.ok ? { ok: true, data: result.data.items } : result;
}

/** Busqueda de inmuebles con sus titulares (`GET /management/properties/managed?q=`). */
export async function searchManagedPropertiesAction(
  query: string,
): Promise<ActionResult<ManagedPropertyDto[]>> {
  const q = query.trim();
  if (q.length < 2 || q.length > QUERY_MAX) return { ok: true, data: [] };
  const result = await callAction(
    `/management/properties/managed?q=${encodeURIComponent(q)}&pageSize=10`,
    { schema: paginatedSchema(ManagedPropertyDtoSchema) },
  );
  return result.ok ? { ok: true, data: result.data.items } : result;
}
