import { MapIcon } from "@/modules/ui/icons";
import { PendingLink } from "../behavior";
import type { QuickBarViewProps } from "../types";

/** Barra de dos acciones de la home en pantallas chicas: «Ver mapa» y «Filtrar» (el panel completo, D41). */
export function EssentialQuickBar({
  label,
  mapLabel,
  pendingLabel,
  mapHref,
  filters,
}: QuickBarViewProps) {
  return (
    <nav aria-label={label} className="bg-background border-foreground border-b py-2 md:hidden">
      <div className="sp-wrap flex gap-2 [&_.sp-btn]:border-foreground">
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
