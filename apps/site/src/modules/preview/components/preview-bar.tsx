import type { Messages } from "@/i18n/messages";
import type { PreviewState } from "@/lib/preview/request-site";

/** Salida de la vista previa (ruta del sitio): un enlace comun, NO `next/link` (un prefetch cerraria la sesion). */
export const PREVIEW_EXIT_PATH = "/api/preview/exit";

/**
 * Indicador de la vista previa del borrador (L07). Componente de servidor, solo se dibuja con el draft mode activo: en
 * el camino normal no existe, no suma JavaScript ni cambia el HTML cacheado. Colores de contraste fijo (no del tema):
 * tiene que verse igual con cualquier tema que se este probando.
 */
export function PreviewBar({
  state,
  labels,
}: {
  state: Exclude<PreviewState, null>;
  labels: Messages["preview"];
}) {
  return (
    <div
      role="status"
      data-preview-bar={state}
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-[#111827] px-4 py-2 text-center text-sm text-white"
    >
      <span>{state === "draft" ? labels.label : labels.expired}</span>
      <a
        href={PREVIEW_EXIT_PATH}
        rel="nofollow"
        className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2"
      >
        {labels.exit}
      </a>
    </div>
  );
}
