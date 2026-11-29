"use server";

import {
  CashTransferCreateSchema,
  CashTransferDtoSchema,
  CashTransferIdParamSchema,
  CashTransferReverseSchema,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeyHeaderSchema,
  type CashTransferDto,
} from "@smartprop/shared";
import { callAction, type CallResult } from "@/lib/api/server/action-call";

const BASE = "/management/cash/transfers";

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
 * Escrituras de traspasos entre cajas (G10, parte 2). Cada accion vuelve a validar con el schema compartido (el navegador
 * no es confiable) y llama a la API por el cliente autenticado: el `tenantId` sale de la sesion. El rol lo decide la API:
 * dueño y administrador hacen traspasos; el retiro de fondos propios y la reversa son solo del dueño (al admin le
 * responde 403 aunque la pantalla no le ofrezca el boton).
 */

/**
 * `POST /management/cash/transfers` (con `Idempotency-Key`, una por intento). Un 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`
 * significa que la caja no tiene el monto o que el retiro dejaria sin cobertura a los terceros (INV-07, O-61).
 */
export async function createCashTransferAction(
  input: unknown,
  idempotencyKey: string,
): Promise<CallResult<CashTransferDto>> {
  const parsed = CashTransferCreateSchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (!parsed.success || !key.success) return invalid();
  return callAction(BASE, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: CashTransferDtoSchema,
  });
}

/** `POST /management/cash/transfers/:id/reverse` (solo dueño). Repetirla responde 409 `ALREADY_REVERSED`. */
export async function reverseCashTransferAction(
  transferId: string,
  input: unknown,
): Promise<CallResult<CashTransferDto>> {
  if (!CashTransferIdParamSchema.safeParse({ id: transferId }).success) return invalid();
  const parsed = CashTransferReverseSchema.safeParse(input);
  if (!parsed.success) return invalid();
  return callAction(`${BASE}/${transferId}/reverse`, {
    method: "POST",
    body: parsed.data,
    schema: CashTransferDtoSchema,
  });
}

export type CreateCashTransferAction = typeof createCashTransferAction;
export type ReverseCashTransferAction = typeof reverseCashTransferAction;
