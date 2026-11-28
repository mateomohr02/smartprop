"use server";

import {
  InstallmentDetailDtoSchema,
  InstallmentLinesReplaceSchema,
  InstallmentVoidSchema,
  type InstallmentDetailDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/management/leases/types/action-result";

const Id = z.uuid();
const BASE = "/management/installments";

/** `PUT /management/installments/:id/lines`: reemplaza las lineas de un borrador (la API decide el estado). */
export async function replaceInstallmentLinesAction(
  installmentId: string,
  input: unknown,
): Promise<ActionResult<InstallmentDetailDto>> {
  const parsed = InstallmentLinesReplaceSchema.safeParse(input);
  if (!Id.safeParse(installmentId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${installmentId}/lines`, {
    method: "PUT",
    body: parsed.data,
    schema: InstallmentDetailDtoSchema,
  });
}

/** `POST /management/installments/:id/issue`: emite el borrador (dueño y admin; ocultar el boton no es un control). */
export async function issueInstallmentAction(
  installmentId: string,
): Promise<ActionResult<InstallmentDetailDto>> {
  if (!Id.safeParse(installmentId).success) return invalidInput();
  return callAction(`${BASE}/${installmentId}/issue`, {
    method: "POST",
    schema: InstallmentDetailDtoSchema,
  });
}

/**
 * `POST /management/installments/:id/void`: descarta un borrador (`draft -> void`, sin asiento). La API pide un motivo de
 * reversa; para un borrador no hay nada que revertir en el libro, asi que se manda `other`.
 */
export async function discardInstallmentAction(
  installmentId: string,
): Promise<ActionResult<InstallmentDetailDto>> {
  if (!Id.safeParse(installmentId).success) return invalidInput();
  return callAction(`${BASE}/${installmentId}/void`, {
    method: "POST",
    body: { reasonCode: "other" },
    schema: InstallmentDetailDtoSchema,
  });
}

/**
 * `POST /management/installments/:id/void` con motivo elegido: anula una cuota emitida sin cobros (L22-09). Solo dueño y admin
 * (la API decide); con cobros responde 409 `INSTALLMENT_HAS_PAYMENTS` y repetirla, 409 `ALREADY_REVERSED`.
 */
export async function voidInstallmentAction(
  installmentId: string,
  input: unknown,
): Promise<ActionResult<InstallmentDetailDto>> {
  const parsed = InstallmentVoidSchema.safeParse(input);
  if (!Id.safeParse(installmentId).success || !parsed.success) return invalidInput();
  return callAction(`${BASE}/${installmentId}/void`, {
    method: "POST",
    body: parsed.data,
    schema: InstallmentDetailDtoSchema,
  });
}
