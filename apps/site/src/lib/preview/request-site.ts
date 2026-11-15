import "server-only";
import type { PublicSitePreviewDto } from "@smartprop/shared/admin";
import type { PublicSiteDto } from "@smartprop/shared/site";
import { cookies, draftMode } from "next/headers";
import { cache } from "react";
import { getPublicSite } from "@/lib/api/public";
import { fetchPreviewSession } from "@/lib/api/public-preview";
import { isPreviewSessionId, PREVIEW_SESSION_COOKIE } from "./session-cookie";

/**
 * Estado de la vista previa en este request:
 *  - `null`: visita normal (el 99,9 % de los pedidos). Ni `cookies()` ni la API de sesiones se tocan: la pagina sigue siendo ISR.
 *  - `draft`: draft mode activo y sesion vigente en la API: se dibuja el BORRADOR de esa sesion.
 *  - `expired`: draft mode activo pero sin sesion (vencida, inexistente, de otro tenant o la API no responde): se dibuja lo
 *    PUBLICADO y la barra avisa que hay que volver a abrir la vista previa desde el panel. Nunca un borrador sin sesion.
 */
export type PreviewState = null | "draft" | "expired";

export interface RequestSite {
  site: PublicSiteDto;
  preview: PreviewState;
}

export interface RequestSiteDeps {
  isDraftMode: () => Promise<boolean>;
  sessionCookie: () => Promise<string | undefined>;
  /** Borrador de la sesion en la API; `null` si no existe, vencio o no se pudo leer. Nunca lanza. */
  loadSession: (sessionId: string) => Promise<PublicSitePreviewDto | null>;
  published: () => Promise<PublicSiteDto>;
}

/**
 * Que `TenantSite` dibuja este request. El borrador sale SOLO de la sesion que guarda la API (consulta firmada, sin
 * cache ni tags), nunca de la Data Cache: no hay forma de que llegue a un visitante sin draft mode (la cookie de Next,
 * verificada contra la clave de la compilacion) Y sin el `sessionId` (256 bits, `httpOnly`) que la API acepte para este tenant.
 */
export async function resolveRequestSite(deps: RequestSiteDeps): Promise<RequestSite> {
  if (!(await deps.isDraftMode())) return { site: await deps.published(), preview: null };
  const sessionId = await deps.sessionCookie();
  const draft = isPreviewSessionId(sessionId) ? await deps.loadSession(sessionId) : null;
  if (draft) return { site: draft, preview: "draft" };
  return { site: await deps.published(), preview: "expired" };
}

/** Una sola resolucion por render (layout, metadata y pagina la comparten), como `getPublicSite`. */
export const getRequestSite = cache((): Promise<RequestSite> =>
  resolveRequestSite({
    isDraftMode: async () => (await draftMode()).isEnabled,
    sessionCookie: async () => (await cookies()).get(PREVIEW_SESSION_COOKIE)?.value,
    // 404 (no existe, vencio, otro tenant) y cualquier falla se tratan igual: se muestra lo publicado. Sin log.
    loadSession: (id) => fetchPreviewSession(id).catch(() => null),
    published: getPublicSite,
  }),
);
