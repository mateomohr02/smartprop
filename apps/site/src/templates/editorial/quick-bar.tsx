import { MapIcon } from "@/modules/ui/icons";
import { PendingLink } from "../behavior";
import type { QuickBarViewProps } from "../types";
import { ED_LABEL, ED_WRAP } from "./ui";

/**
 * Barra de dos acciones bajo la cabecera, solo en pantallas chicas: dos celdas separadas por un filete, en versalitas.
 * «Ver mapa» lleva al listado en la vista de mapa y muestra su estado pendiente al instante; «Filtrar» abre aca mismo
 * el panel de filtros (`filters`, comportamiento compartido; su boton se viste aca con selectores descendientes).
 */
export function EditorialQuickBar({
  label,
  mapLabel,
  pendingLabel,
  mapHref,
  filters,
}: QuickBarViewProps) {
  return (
    <nav aria-label={label} className="border-line bg-background border-b md:hidden">
      <div
        className={`${ED_WRAP} divide-line grid grid-cols-2 divide-x [&_.sp-btn]:min-h-12 [&_.sp-btn]:border-0 [&_.sp-btn]:bg-transparent [&_.sp-btn]:px-0 [&_.sp-btn]:text-xs [&_.sp-btn]:font-semibold [&_.sp-btn]:tracking-[0.16em] [&_.sp-btn]:uppercase [&_.sp-btn:hover]:translate-y-0`}
      >
        <PendingLink
          href={mapHref}
          pendingLabel={pendingLabel}
          className={`inline-flex min-h-12 w-full items-center justify-center gap-2.5 ${ED_LABEL}`}
        >
          <MapIcon />
          {mapLabel}
        </PendingLink>
        {filters}
      </div>
    </nav>
  );
}
