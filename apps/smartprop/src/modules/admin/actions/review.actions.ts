"use server";

import {
  ApproveCatalogItemSchema,
  CatalogReviewResultDtoSchema,
  CorrectCatalogNameSchema,
  ErrorLogActionSchema,
  ErrorLogDetailDtoSchema,
  MergeCatalogItemsResponseSchema,
  MergeCatalogItemsSchema,
  OutboxRetryResultDtoSchema,
  RetryOutboxJobSchema,
  type CatalogReviewResultDto,
  type ErrorLogDetailDto,
  type MergeCatalogItemsResponse,
  type OutboxRetryResultDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Escrituras de B3: ubicaciones pendientes (L13, reutiliza los endpoints de catalogo del superadmin), errores
 * agrupados (D17) y envios fallidos del outbox (D15). Nada de esto toca contactos ni leads (SEC-15): los envios se
 * ven solo por id y estado.
 */

/** `POST /admin/catalog/:id/approve`. 409 `ALREADY_REVIEWED` si otra persona ya lo reviso. */
export async function approveNeighborhoodAction(
  neighborhoodId: string,
): Promise<ActionResult<CatalogReviewResultDto>> {
  if (!Id.safeParse(neighborhoodId).success) return invalidInput();
  const parsed = ApproveCatalogItemSchema.safeParse({});
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/catalog/${neighborhoodId}/approve`, {
    method: "POST",
    body: parsed.data,
    schema: CatalogReviewResultDtoSchema,
  });
}

/** `POST /admin/catalog/:id/correct`: corrige el nombre; el barrio sigue pendiente hasta aprobarlo. */
export async function correctNeighborhoodAction(
  neighborhoodId: string,
  input: unknown,
): Promise<ActionResult<CatalogReviewResultDto>> {
  if (!Id.safeParse(neighborhoodId).success) return invalidInput();
  const parsed = CorrectCatalogNameSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/catalog/${neighborhoodId}/correct`, {
    method: "POST",
    body: parsed.data,
    schema: CatalogReviewResultDtoSchema,
  });
}

/** `POST /admin/catalog/:id/merge`: fusiona el barrio pendiente con uno aprobado (`targetId`). */
export async function mergeNeighborhoodAction(
  sourceId: string,
  targetId: string,
): Promise<ActionResult<MergeCatalogItemsResponse>> {
  if (!Id.safeParse(sourceId).success) return invalidInput();
  const parsed = MergeCatalogItemsSchema.safeParse({ targetId });
  if (!parsed.success || parsed.data.targetId === sourceId) return invalidInput();
  return callAction(`/admin/catalog/${sourceId}/merge`, {
    method: "POST",
    body: parsed.data,
    schema: MergeCatalogItemsResponseSchema,
  });
}

/** `POST /admin/errors/:id/resolve`: nota obligatoria (queda en la auditoria). */
export async function resolveErrorAction(
  errorId: string,
  input: unknown,
): Promise<ActionResult<ErrorLogDetailDto>> {
  if (!Id.safeParse(errorId).success) return invalidInput();
  const parsed = ErrorLogActionSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/errors/${errorId}/resolve`, {
    method: "POST",
    body: parsed.data,
    schema: ErrorLogDetailDtoSchema,
  });
}

/** `POST /admin/errors/:id/reopen`: nota obligatoria. */
export async function reopenErrorAction(
  errorId: string,
  input: unknown,
): Promise<ActionResult<ErrorLogDetailDto>> {
  if (!Id.safeParse(errorId).success) return invalidInput();
  const parsed = ErrorLogActionSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/errors/${errorId}/reopen`, {
    method: "POST",
    body: parsed.data,
    schema: ErrorLogDetailDtoSchema,
  });
}

/** `POST /admin/outbox/:id/retry`: solo un envio `failed` se reintenta; nota obligatoria. */
export async function retryOutboxJobAction(
  jobId: string,
  input: unknown,
): Promise<ActionResult<OutboxRetryResultDto>> {
  if (!Id.safeParse(jobId).success) return invalidInput();
  const parsed = RetryOutboxJobSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/admin/outbox/${jobId}/retry`, {
    method: "POST",
    body: parsed.data,
    schema: OutboxRetryResultDtoSchema,
  });
}
