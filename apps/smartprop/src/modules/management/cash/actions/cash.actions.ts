"use server";

import {
  CashAccountCreateSchema,
  CashAccountDtoSchema,
  CashAccountIdParamSchema,
  CashAccountUpdateSchema,
  type CashAccountDto,
} from "@smartprop/shared";
import { callAction, type CallResult } from "@/lib/api/server/action-call";

const BASE = "/management/cash-accounts";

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
 * Escrituras de cajas y bancos (G10). Cada accion vuelve a validar con el schema compartido (el navegador no es
 * confiable) y llama a la API por el cliente autenticado: el tenant sale de la sesion y el rol lo decide la API (solo
 * dueño y administrador; a un agente le responde 403). Un nombre repetido o desactivar con saldo responde 409.
 */

/** `POST /management/cash-accounts`. */
export async function createCashAccountAction(input: unknown): Promise<CallResult<CashAccountDto>> {
  const parsed = CashAccountCreateSchema.safeParse(input);
  if (!parsed.success) return invalid();
  return callAction(BASE, { method: "POST", body: parsed.data, schema: CashAccountDtoSchema });
}

/** `PUT /management/cash-accounts/:id`: solo cambian el nombre y el estado. */
export async function updateCashAccountAction(
  accountId: string,
  input: unknown,
): Promise<CallResult<CashAccountDto>> {
  if (!CashAccountIdParamSchema.safeParse({ id: accountId }).success) return invalid();
  const parsed = CashAccountUpdateSchema.safeParse(input);
  if (!parsed.success) return invalid();
  return callAction(`${BASE}/${accountId}`, {
    method: "PUT",
    body: parsed.data,
    schema: CashAccountDtoSchema,
  });
}

export type CreateCashAccountAction = typeof createCashAccountAction;
export type UpdateCashAccountAction = typeof updateCashAccountAction;
