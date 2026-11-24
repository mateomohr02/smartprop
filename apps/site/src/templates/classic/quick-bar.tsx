import { MapIcon } from "@/modules/ui/icons";
import { PendingLink } from "@/modules/ui/components/pending-link";
import type { QuickBarViewProps } from "../types";

/**
 * Barra de dos acciones bajo la cabecera, solo en pantallas chicas. «Ver mapa» lleva al listado en la vista de mapa
 * (`?vista=mapa`) y muestra su estado pendiente al instante. «Filtrar» abre AHI MISMO, en la portada, el panel
 * completo de filtros (`filters`: el mismo formulario del listado, D41).
 */
export function ClassicQuickBar({
  label,
  mapLabel,
  pendingLabel,
  mapHref,
  filters,
}: QuickBarViewProps) {
  return (
    <nav aria-label={label} className="bg-surface border-line border-b py-2.5 md:hidden">
      <div className="sp-wrap flex gap-3">
        <div className="flex-1">
          <PendingLink
            href={mapHref}
            pendingLabel={pendingLabel}
            className="sp-btn sp-btn-outline sp-btn-sm w-full"
          >
            <MapIcon />
            {mapLabel}
          </PendingLink>
        </div>
        {filters}
      </div>
    </nav>
  );
}
