"use server";

import {
  DocumentDtoSchema,
  DocumentUploadFieldsSchema,
  SignedLinkDtoSchema,
  checkDocumentFile,
  type DocumentDto,
  type SignedLinkDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "@/modules/management/leases/types/action-result";

const Id = z.uuid();

function rejected<T>(code: "DOCUMENT_TOO_LARGE" | "DOCUMENT_TYPE_NOT_ALLOWED"): ActionResult<T> {
  return {
    ok: false,
    kind: "validation",
    statusCode: code === "DOCUMENT_TOO_LARGE" ? 413 : 422,
    code,
    message: "",
    fieldErrors: [],
  };
}

/**
 * `POST /management/documents` (`multipart/form-data`). El navegador no habla con la API: manda el archivo a esta accion y el
 * servidor lo reenvia con el token de la cookie httpOnly. Se vuelve a verificar tamano y tipo por los primeros bytes (la API lo
 * hace de nuevo y es la que manda); ningun campo es una clave de objeto.
 */
export async function uploadDocumentAction(formData: FormData): Promise<ActionResult<DocumentDto>> {
  const file = formData.get("file");
  const fields = DocumentUploadFieldsSchema.safeParse({
    kind: formData.get("kind"),
    ownerType: formData.get("ownerType"),
    ownerId: formData.get("ownerId"),
  });
  if (!(file instanceof File) || !fields.success) return invalidInput();

  const check = checkDocumentFile(new Uint8Array(await file.arrayBuffer()));
  if (!check.ok) return rejected(check.code);

  const body = new FormData();
  body.set("kind", fields.data.kind);
  body.set("ownerType", fields.data.ownerType);
  body.set("ownerId", fields.data.ownerId);
  body.set("file", file, file.name);
  return callAction("/management/documents", {
    method: "POST",
    formData: body,
    schema: DocumentDtoSchema,
  });
}

/** `GET /management/documents/:id/link`: URL firmada de 5 minutos. Se pide al momento de descargar y no se guarda. */
export async function getDocumentLinkAction(
  documentId: string,
): Promise<ActionResult<SignedLinkDto>> {
  if (!Id.safeParse(documentId).success) return invalidInput();
  return callAction(`/management/documents/${documentId}/link`, { schema: SignedLinkDtoSchema });
}

/** `DELETE /management/documents/:id`: borrado logico. */
export async function deleteDocumentAction(documentId: string): Promise<ActionResult<null>> {
  if (!Id.safeParse(documentId).success) return invalidInput();
  return callAction(`/management/documents/${documentId}`, {
    method: "DELETE",
    schema: z.null(),
  });
}
