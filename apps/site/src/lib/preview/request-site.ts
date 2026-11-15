import "server-only";
import type { PublicSiteDto } from "@smartprop/shared/site";
import { cookies, draftMode } from "next/headers";
import { cache } from "react";
import { getPublicSite } from "@/lib/api/public";
import { getPreviewStore, PREVIEW_SESSION_COOKIE, type PreviewSessionStore } from "./session-store";

/**
 * Estado de la vista previa en este request:
 *  - `null`: visita normal (el 99,9 % de los pedidos). Ni `cookies()` ni la tienda se tocan: la pagina sigue siendo ISR.
 *  - `draft`: draft mode activo y sesion vigente: se dibuja el BORRADOR de esta sesion.
 *  - `expired`: draft mode activo pero sin sesion (otra instancia, vencida o ya cerrada): se dibuja lo PUBLICADO y la barra
 *    avisa que hay que volver a abrir la vista previa desde el panel. Nunca muestra un borrador sin sesion.
 */
export type PreviewState = null | "draft" | "expired";

export interface RequestSite {
  site: PublicSiteDto;
  preview: PreviewState;
}

export interface RequestSiteDeps {
  isDraftMode: () => Promise<boolean>;
  sessionCookie: () => Promise<string | undefined>;
  store: PreviewSessionStore;
  published: () => Promise<PublicSiteDto>;
}

/**
 * Que `TenantSite` dibuja este request. El borrador sale SOLO de la sesion (en memoria de esta instancia), nunca de la
 * Data Cache ni de un tag: no hay forma de que llegue a un visitante sin draft mode (la cookie de Next, verificada contra
 * la clave de la compilacion) Y sin el identificador de sesion (256 bits, `httpOnly`).
 */
export async function resolveRequestSite(deps: RequestSiteDeps): Promise<RequestSite> {
  if (!(await deps.isDraftMode())) return { site: await deps.published(), preview: null };
  const draft = deps.store.get(await deps.sessionCookie());
  if (draft) return { site: draft, preview: "draft" };
  return { site: await deps.published(), preview: "expired" };
}

/** Una sola resolucion por render (layout, metadata y pagina la comparten), como `getPublicSite`. */
export const getRequestSite = cache((): Promise<RequestSite> =>
  resolveRequestSite({
    isDraftMode: async () => (await draftMode()).isEnabled,
    sessionCookie: async () => (await cookies()).get(PREVIEW_SESSION_COOKIE)?.value,
    store: getPreviewStore(),
    published: getPublicSite,
  }),
);
