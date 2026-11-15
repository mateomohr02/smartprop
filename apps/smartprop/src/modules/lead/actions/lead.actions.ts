"use server";

import {
  CreateLeadActivitySchema,
  CreateManualLeadSchema,
  CreateVisitSchema,
  LeadActivityDtoSchema,
  LeadDetailDtoSchema,
  TransitionLeadSchema,
  UpdateLeadSchema,
  UpdateVisitSchema,
  VisitDtoSchema,
  type LeadActivityDto,
  type LeadDetailDto,
  type VisitDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Escrituras del CRM (P4, P5). Cada accion vuelve a validar con el schema compartido (el navegador no es confiable)
 * y llama a la API por el cliente autenticado: el `tenantId` sale de la sesion, nunca del cuerpo. La API decide
 * los permisos y que recurso existe: un lead de otra inmobiliaria responde 404.
 */

/** `POST /leads`: carga manual (WhatsApp, telefono u oficina). */
export async function createManualLeadAction(input: unknown): Promise<ActionResult<LeadDetailDto>> {
  const parsed = CreateManualLeadSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/leads", { method: "POST", body: parsed.data, schema: LeadDetailDtoSchema });
}

/** `PUT /leads/:id`: reasignar el lead o cambiar la publicacion de interes. */
export async function updateLeadAction(
  leadId: string,
  input: unknown,
): Promise<ActionResult<LeadDetailDto>> {
  if (!Id.safeParse(leadId).success) return invalidInput();
  const parsed = UpdateLeadSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/leads/${leadId}`, {
    method: "PUT",
    body: parsed.data,
    schema: LeadDetailDtoSchema,
  });
}

/** `POST /leads/:id/transition` (L04): 409 `INVALID_TRANSITION` si el lead cambio de estado mientras tanto. */
export async function transitionLeadAction(
  leadId: string,
  input: unknown,
): Promise<ActionResult<LeadDetailDto>> {
  if (!Id.safeParse(leadId).success) return invalidInput();
  const parsed = TransitionLeadSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/leads/${leadId}/transition`, {
    method: "POST",
    body: parsed.data,
    schema: LeadDetailDtoSchema,
  });
}

/** `POST /leads/:id/activities`: una nota o una llamada. */
export async function addLeadActivityAction(
  leadId: string,
  input: unknown,
): Promise<ActionResult<LeadActivityDto>> {
  if (!Id.safeParse(leadId).success) return invalidInput();
  const parsed = CreateLeadActivitySchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/leads/${leadId}/activities`, {
    method: "POST",
    body: parsed.data,
    schema: LeadActivityDtoSchema,
  });
}

/** `POST /visits`: agenda una visita desde un lead. NO cambia el estado del lead. */
export async function createVisitAction(input: unknown): Promise<ActionResult<VisitDto>> {
  const parsed = CreateVisitSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/visits", { method: "POST", body: parsed.data, schema: VisitDtoSchema });
}

/** `PUT /visits/:id`: completar o cancelar una visita agendada. NO cambia el estado del lead. */
export async function updateVisitAction(
  visitId: string,
  input: unknown,
): Promise<ActionResult<VisitDto>> {
  if (!Id.safeParse(visitId).success) return invalidInput();
  const parsed = UpdateVisitSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/visits/${visitId}`, {
    method: "PUT",
    body: parsed.data,
    schema: VisitDtoSchema,
  });
}
