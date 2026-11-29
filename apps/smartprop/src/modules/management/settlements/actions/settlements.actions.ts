"use server";

import {
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeyHeaderSchema,
  SettlementCreateSchema,
  SettlementDetailDtoSchema,
  SettlementExclusionsSchema,
  SettlementIdParamSchema,
  SettlementPaySchema,
  SettlementPdfLinkDtoSchema,
  SettlementResendEmailDtoSchema,
  SettlementReversePaymentSchema,
  type SettlementDetailDto,
  type SettlementPdfLinkDto,
  type SettlementResendEmailDto,
} from "@smartprop/shared";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/management/leases/types/action-result";

const BASE = "/management/settlements";

function validId(id: string): boolean {
  return SettlementIdParamSchema.safeParse({ id }).success;
}

/**
 * Escrituras de las liquidaciones a propietarios (G8, L18). Cada acción vuelve a validar con el schema compartido (el navegador
 * no es confiable) y llama a la API por el cliente autenticado: el tenant sale de la sesión y el rol lo decide la API (dueño y
 * administrador; revertir un pago, solo el dueño). Ninguna acción envía importes ni líneas: el servidor calcula.
 */

/** `POST /management/settlements`: crea el borrador (201) o devuelve el que ya había (200). */
export async function createSettlementAction(
  input: unknown,
): Promise<ActionResult<SettlementDetailDto>> {
  const parsed = SettlementCreateSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(BASE, { method: "POST", body: parsed.data, schema: SettlementDetailDtoSchema });
}

/** `PUT /management/settlements/:id/exclusions`: el conjunto completo de ítems que se dejan para la próxima. */
export async function setExclusionsAction(
  settlementId: string,
  input: unknown,
): Promise<ActionResult<SettlementDetailDto>> {
  const parsed = SettlementExclusionsSchema.safeParse(input);
  if (!validId(settlementId) || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${settlementId}/exclusions`, {
    method: "PUT",
    body: parsed.data,
    schema: SettlementDetailDtoSchema,
  });
}

/** `POST /management/settlements/:id/issue`: asigna número, genera el PDF y encola el email `settlement_issued`. */
export async function issueSettlementAction(
  settlementId: string,
): Promise<ActionResult<SettlementDetailDto>> {
  if (!validId(settlementId)) return invalidInput();
  return callAction(`${BASE}/${settlementId}/issue`, {
    method: "POST",
    schema: SettlementDetailDtoSchema,
  });
}

/**
 * `POST /management/settlements/:id/pay`: paga con transferencia (con caja) o cierra sin ella (neto cero o negativo). Lleva
 * `Idempotency-Key`, que genera la pantalla una vez por intento: un doble clic o un corte de red no pagan dos veces.
 */
export async function paySettlementAction(
  settlementId: string,
  input: unknown,
  idempotencyKey: string,
): Promise<ActionResult<SettlementDetailDto>> {
  const parsed = SettlementPaySchema.safeParse(input);
  const key = IdempotencyKeyHeaderSchema.safeParse(idempotencyKey);
  if (!validId(settlementId) || !parsed.success || !key.success) return invalidInput();
  return callAction(`${BASE}/${settlementId}/pay`, {
    method: "POST",
    body: parsed.data,
    headers: { [IDEMPOTENCY_KEY_HEADER]: key.data },
    schema: SettlementDetailDtoSchema,
  });
}

/** `POST /management/settlements/:id/void`: anula un borrador o una emitida. */
export async function voidSettlementAction(
  settlementId: string,
): Promise<ActionResult<SettlementDetailDto>> {
  if (!validId(settlementId)) return invalidInput();
  return callAction(`${BASE}/${settlementId}/void`, {
    method: "POST",
    schema: SettlementDetailDtoSchema,
  });
}

/** `POST /management/settlements/:id/reverse-payment`: solo el dueño (la API decide). */
export async function reverseSettlementPaymentAction(
  settlementId: string,
  input: unknown,
): Promise<ActionResult<SettlementDetailDto>> {
  const parsed = SettlementReversePaymentSchema.safeParse(input);
  if (!validId(settlementId) || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${settlementId}/reverse-payment`, {
    method: "POST",
    body: parsed.data,
    schema: SettlementDetailDtoSchema,
  });
}

/** `POST /management/settlements/:id/resend-email` → 202. */
export async function resendSettlementEmailAction(
  settlementId: string,
): Promise<ActionResult<SettlementResendEmailDto>> {
  if (!validId(settlementId)) return invalidInput();
  return callAction(`${BASE}/${settlementId}/resend-email`, {
    method: "POST",
    schema: SettlementResendEmailDtoSchema,
  });
}

/** `GET /management/settlements/:id/pdf`: enlace firmado de 5 minutos. Se pide al tocar el botón y no se guarda. */
export async function getSettlementPdfLinkAction(
  settlementId: string,
): Promise<ActionResult<SettlementPdfLinkDto>> {
  if (!validId(settlementId)) return invalidInput();
  return callAction(`${BASE}/${settlementId}/pdf`, { schema: SettlementPdfLinkDtoSchema });
}
