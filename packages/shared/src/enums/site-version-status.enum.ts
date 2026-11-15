import { z } from "zod";

/**
 * Estado de una `TenantSiteVersion` (L07, D1.5). Una versión es un snapshot inmutable de la configuración:
 *  - `draft`: borrador. El borrador vive en `TenantSite.draftConfig`; el valor existe para que el contrato
 *    pueda describirlo en el mismo DTO (ver informe de M9-01: la fila de versión nace al publicar).
 *  - `published`: snapshot creado por una publicación normal.
 *  - `rolled_back`: snapshot creado por un rollback (copia de una versión anterior; lleva `restoredFromVersion`).
 * Cuál está en producción NO lo dice el estado sino `TenantSite.publishedVersion` (`isCurrent` en el DTO).
 */
export const SITE_VERSION_STATUSES = ["draft", "published", "rolled_back"] as const;
export const SiteVersionStatusSchema = z.enum(
  SITE_VERSION_STATUSES,
  "El estado de la versión del sitio no es válido",
);
export type SiteVersionStatus = z.infer<typeof SiteVersionStatusSchema>;
