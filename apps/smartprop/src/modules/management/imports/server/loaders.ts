import "server-only";
import { ImportJobDtoSchema, type ImportJobDto } from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** `GET /management/imports/:id` desde un Server Component (para volver a una importacion al recargar la pantalla). */
export function loadImportJob(importId: string, returnTo: string): Promise<Loaded<ImportJobDto>> {
  return load(() =>
    authedRequest(`/management/imports/${importId}`, {
      schema: ImportJobDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
