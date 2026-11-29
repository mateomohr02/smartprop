"use server";

import {
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeyHeaderSchema,
  LeasePaymentCreateSchema,
  LeasePaymentDtoSchema,
  LeasePaymentReverseSchema,
  SignedLinkDtoSchema,
  type LeasePaymentDto,
  type SignedLinkDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/management/leases/types/action-result";

const Id = z.uuid();
const BASE = "/management";

/**
 * `POST /management/payments`: registra un cobro (L17). Lleva `Idempotency-Key`, que genera la pantalla una vez por intento
 * de envio y reusa en los reintentos: un doble clic o un corte de red no crean dos cobros. Un 200 (reintento identico)
 * es un exito igual que el 201. El `tenantId` nunca viaja: sale de la sesion en la API.
 */
export async function createPaymentAction(
  input: unknown,
  idempotencyKey: string,
): Promise<ActionResult<LeasePaymentDto>> {
  const parsed = LeasePaymentCreateSchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (!parsed.success || !key.success) return invalidInput();
  return callAction(`${BASE}/payments`, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: LeasePaymentDtoSchema,
  });
}

/** `POST /management/payments/:id/reverse`: revierte un cobro con motivo codificado y nota (L22). Dueño y admin (la API decide). */
export async function reversePaymentAction(
  paymentId: string,
  input: unknown,
): Promise<ActionResult<LeasePaymentDto>> {
  const parsed = LeasePaymentReverseSchema.safeParse(input);
  if (!Id.safeParse(paymentId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/payments/${paymentId}/reverse`, {
    method: "POST",
    body: parsed.data,
    schema: LeasePaymentDtoSchema,
  });
}

/** `GET /management/receipts/:id/pdf`: enlace firmado del PDF. Se pide al tocar el boton y no se guarda. */
export async function getReceiptLinkAction(
  receiptId: string,
): Promise<ActionResult<SignedLinkDto>> {
  if (!Id.safeParse(receiptId).success) return invalidInput();
  return callAction(`${BASE}/receipts/${receiptId}/pdf`, { schema: SignedLinkDtoSchema });
}
