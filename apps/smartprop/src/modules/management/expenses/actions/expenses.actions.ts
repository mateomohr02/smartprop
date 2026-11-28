"use server";

import {
  ExpenseCreateSchema,
  ExpenseDtoSchema,
  ExpenseIdParamSchema,
  ExpensePaySchema,
  ExpenseVoidSchema,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeyHeaderSchema,
  LeaseContractListDtoSchema,
  PersonListDtoSchema,
  type ExpenseDto,
  type LeaseContractSummaryDto,
  type PersonSummaryDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction, type CallResult } from "@/lib/api/server/action-call";

const BASE = "/management";
const Id = z.uuid();
const QUERY_MAX = 80;

function invalid<T>(): CallResult<T> {
  return {
    ok: false,
    kind: "validation",
    statusCode: 422,
    message: "Revisá los datos ingresados.",
    fieldErrors: [],
  };
}

/**
 * Escrituras de gastos (G9). Cada accion vuelve a validar con el schema compartido (el navegador no es confiable) y llama a
 * la API por el cliente autenticado: el `tenantId` sale de la sesion y los titulares y el reparto los calcula la API, nunca
 * el cuerpo. El rol (dueño y administrador) lo decide la API; ocultar un boton no es un control.
 */

/** `POST /management/expenses` (con `Idempotency-Key`, una por intento). Con `payNow` registra tambien el pago. */
export async function createExpenseAction(
  input: unknown,
  idempotencyKey: string,
): Promise<CallResult<ExpenseDto>> {
  const parsed = ExpenseCreateSchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (!parsed.success || !key.success) return invalid();
  return callAction(`${BASE}/expenses`, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: ExpenseDtoSchema,
  });
}

/**
 * `POST /management/expenses/:id/pay` (con `Idempotency-Key`). 422 `EXPENSE_CUSTODY_MISMATCH` si la caja no es de la custodia
 * que exige el gasto; 409 `INSUFFICIENT_THIRD_PARTY_FUNDS` si la caja no tiene el monto.
 */
export async function payExpenseAction(
  expenseId: string,
  input: unknown,
  idempotencyKey: string,
): Promise<CallResult<ExpenseDto>> {
  const parsed = ExpensePaySchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (
    !ExpenseIdParamSchema.safeParse({ id: expenseId }).success ||
    !parsed.success ||
    !key.success
  ) {
    return invalid();
  }
  return callAction(`${BASE}/expenses/${expenseId}/pay`, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: ExpenseDtoSchema,
  });
}

/**
 * `POST /management/expenses/:id/void`: anula el gasto con motivo codificado. Si estaba pagado la API revierte primero el pago
 * y despues el reconocimiento. 409 `IN_ISSUED_SETTLEMENT` si ya esta en una liquidacion emitida; 409 `ALREADY_REVERSED`.
 */
export async function voidExpenseAction(
  expenseId: string,
  input: unknown,
): Promise<CallResult<ExpenseDto>> {
  const parsed = ExpenseVoidSchema.safeParse(input);
  if (!ExpenseIdParamSchema.safeParse({ id: expenseId }).success || !parsed.success) {
    return invalid();
  }
  return callAction(`${BASE}/expenses/${expenseId}/void`, {
    method: "POST",
    body: parsed.data,
    schema: ExpenseDtoSchema,
  });
}

/** Busqueda de proveedores (personas con el rol `supplier`) para el alta de un gasto. */
export async function searchSuppliersAction(
  query: string,
): Promise<CallResult<PersonSummaryDto[]>> {
  const q = query.trim();
  if (q.length < 2 || q.length > QUERY_MAX) return { ok: true, data: [] };
  const result = await callAction(
    `${BASE}/people?q=${encodeURIComponent(q)}&role=supplier&pageSize=10`,
    { schema: PersonListDtoSchema },
  );
  return result.ok ? { ok: true, data: result.data.items } : result;
}

/** Contratos de un inmueble (para elegir el contrato de un gasto a cargo del inquilino). Los borradores no sirven. */
export async function listPropertyLeasesAction(
  propertyId: string,
): Promise<CallResult<LeaseContractSummaryDto[]>> {
  if (!Id.safeParse(propertyId).success) return invalid();
  const result = await callAction(`${BASE}/contracts?propertyId=${propertyId}&pageSize=20`, {
    schema: LeaseContractListDtoSchema,
  });
  return result.ok
    ? { ok: true, data: result.data.items.filter((lease) => lease.status !== "draft") }
    : result;
}

export type CreateExpenseAction = typeof createExpenseAction;
export type PayExpenseAction = typeof payExpenseAction;
export type VoidExpenseAction = typeof voidExpenseAction;
export type SearchSuppliersAction = typeof searchSuppliersAction;
export type ListPropertyLeasesAction = typeof listPropertyLeasesAction;
