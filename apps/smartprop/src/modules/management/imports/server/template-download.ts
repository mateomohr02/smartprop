import "server-only";
import { downloadFromApi, type RawDownload } from "@/lib/api/server/raw-download";
import type { TemplateFormat } from "../lib/paths";

export const TEMPLATE_CONTENT_TYPES: Record<TemplateFormat, string> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * Baja la plantilla de la API (`GET /management/imports/template?format=`) por el cliente central de descargas, con el access
 * token. El cuerpo se entrega tal cual: lo arma la API a partir de `packages/shared`, el panel no lo toca. Solo se acepta el tipo
 * que corresponde al formato pedido; cualquier otra respuesta 200 es un fallo de la API.
 */
export function downloadImportTemplate(
  format: TemplateFormat,
  bearer: string,
): Promise<RawDownload> {
  return downloadFromApi(
    `/management/imports/template?format=${format}`,
    bearer,
    TEMPLATE_CONTENT_TYPES[format],
  );
}
