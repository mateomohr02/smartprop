"use server";

import {
  ImportConfirmSchema,
  ImportJobDtoSchema,
  ImportPreviewDtoSchema,
  ImportRowListDtoSchema,
  ImportRowListQuerySchema,
  detectImportFormat,
  isImportFileSizeValid,
  type ImportJobDto,
  type ImportPreviewDto,
  type ImportRowListDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction, type CallResult } from "@/lib/api/server/action-call";
import { invalidInput } from "@/modules/management/leases/types/action-result";

const Id = z.uuid();

/** Pocas filas por pagina: en el celular cada error es una tarjeta y la confirmacion queda al final. */
const ERRORS_PAGE_SIZE = 10;

/** Un archivo que ni siquiera vale la pena mandar: se explica sin llamar a la API (la API vuelve a verificar). */
function rejected<T>(code: "IMPORT_FILE_TOO_LARGE" | "IMPORT_FILE_INVALID"): CallResult<T> {
  return {
    ok: false,
    kind: "validation",
    statusCode: code === "IMPORT_FILE_TOO_LARGE" ? 413 : 422,
    code,
    message: "",
    fieldErrors: [],
  };
}

/**
 * `POST /management/imports` (`multipart/form-data`, un solo campo `file`). El navegador no habla con la API: manda el
 * archivo a esta accion y el servidor lo reenvia con el token de la cookie httpOnly. No manda ningun otro campo (el
 * tenant sale de la sesion). Vuelve a verificar tamano y tipo por los primeros bytes; la API es la que manda.
 */
export async function uploadImportAction(
  formData: FormData,
): Promise<CallResult<ImportPreviewDto>> {
  const file = formData.get("file");
  if (!(file instanceof File)) return invalidInput();
  if (!isImportFileSizeValid(file.size)) {
    return rejected(file.size === 0 ? "IMPORT_FILE_INVALID" : "IMPORT_FILE_TOO_LARGE");
  }
  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  if (detectImportFormat(head) === null) return rejected("IMPORT_FILE_INVALID");

  const body = new FormData();
  body.set("file", file, file.name);
  return callAction("/management/imports", {
    method: "POST",
    formData: body,
    schema: ImportPreviewDtoSchema,
  });
}

/** `GET /management/imports/:id`: el estado de la importacion (tambien lo usa el sondeo del resultado). */
export async function getImportJobAction(importId: string): Promise<CallResult<ImportJobDto>> {
  if (!Id.safeParse(importId).success) return invalidInput();
  return callAction(`/management/imports/${importId}`, { schema: ImportJobDtoSchema });
}

const RowsInput = z.object({
  importId: z.uuid(),
  sheet: ImportRowListQuerySchema.shape.sheet,
  page: z.number().int().min(1).max(100_000),
});

/** `GET /management/imports/:id/rows?status=error&sheet&page`: las filas con error de una hoja, sin su dato. */
export async function listImportRowErrorsAction(input: {
  importId: string;
  sheet: z.infer<typeof ImportRowListQuerySchema>["sheet"];
  page: number;
}): Promise<CallResult<ImportRowListDto>> {
  const parsed = RowsInput.safeParse(input);
  if (!parsed.success) return invalidInput();
  const params = new URLSearchParams({
    status: "error",
    page: String(parsed.data.page),
    pageSize: String(ERRORS_PAGE_SIZE),
  });
  if (parsed.data.sheet) params.set("sheet", parsed.data.sheet);
  return callAction(`/management/imports/${parsed.data.importId}/rows?${params.toString()}`, {
    schema: ImportRowListDtoSchema,
  });
}

/**
 * `POST /management/imports/:id/confirm`. `skipInvalidRows` es una decision explicita de la persona: sin ella, confirmar con
 * errores es 409 `IMPORT_HAS_ERRORS`. La API encola la aplicacion y devuelve el estado; el resultado se consulta aparte.
 */
export async function confirmImportAction(
  importId: string,
  skipInvalidRows: boolean,
): Promise<CallResult<ImportJobDto>> {
  const body = ImportConfirmSchema.safeParse({ skipInvalidRows });
  if (!Id.safeParse(importId).success || !body.success) return invalidInput();
  return callAction(`/management/imports/${importId}/confirm`, {
    method: "POST",
    body: body.data,
    schema: ImportJobDtoSchema,
  });
}

/** `POST /management/imports/:id/cancel`: `validated -> cancelled`; la API vacia el dato de las filas. */
export async function cancelImportAction(importId: string): Promise<CallResult<ImportJobDto>> {
  if (!Id.safeParse(importId).success) return invalidInput();
  return callAction(`/management/imports/${importId}/cancel`, {
    method: "POST",
    schema: ImportJobDtoSchema,
  });
}
