import { BASE_PATH } from "@/config/routes";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** Rutas de G14 (sin basePath, salvo la descarga y la barra de direcciones, que no pasan por `next/link`). */
export const IMPORT_ROUTE = `${MANAGEMENT_ROUTES.home}/importar`;
export const IMPORT_TEMPLATE_ROUTE = `${IMPORT_ROUTE}/plantilla`;

export const TEMPLATE_FORMATS = ["csv", "xlsx"] as const;
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number];

/** Avisos de una descarga de la plantilla que no salio bien (`?aviso=`). */
export const TEMPLATE_NOTICES = ["permiso", "plan", "red", "falla"] as const;
export type TemplateNotice = (typeof TEMPLATE_NOTICES)[number];

/** Enlace de descarga de la plantilla (enlace comun: lleva el basePath). */
export function templateHref(format: TemplateFormat): string {
  return `${BASE_PATH}${IMPORT_TEMPLATE_ROUTE}?formato=${format}`;
}

/** Pantalla con una importacion abierta (se puede volver a ella recargando) o con un aviso. */
export function importHref(importId?: string, notice?: TemplateNotice): string {
  const params = new URLSearchParams();
  if (importId) params.set("importacion", importId);
  if (notice) params.set("aviso", notice);
  const text = params.toString();
  return text ? `${IMPORT_ROUTE}?${text}` : IMPORT_ROUTE;
}
