import { ListingGridSkeleton } from "@/modules/property/components/listing-grid";
import type { ListingsLoadingViewProps, ListingsPageViewProps } from "../types";

/** Listado (S2): franja con el titulo (`h1`) y, debajo, el resultado que arma la pagina (dentro de su `Suspense`). */
export function ClassicListingsPage({ title, children }: ListingsPageViewProps) {
  return (
    <>
      <div className="bg-surface border-line border-b py-8 sm:py-12">
        <div className="sp-wrap">
          <span aria-hidden="true" className="bg-secondary mb-4 block h-1 w-12 rounded-full" />
          <h1 className="sp-title">{title}</h1>
        </div>
      </div>
      {children}
    </>
  );
}

/** Esqueleto del listado: panel de filtros y tarjetas (o mapa) con su forma final, sin salto de layout. */
export function ClassicListingsLoading({ loadingLabel, mapView }: ListingsLoadingViewProps) {
  return (
    <div className="sp-wrap pt-6 pb-16">
      <p role="status" className="sr-only">
        {loadingLabel}
      </p>
      <div className="grid items-start gap-5 md:grid-cols-[19rem_1fr] md:gap-10">
        <div className="sp-skeleton h-12 w-32 md:h-[28rem] md:w-auto" />
        {mapView ? (
          <div className="sp-skeleton h-[32rem] w-full rounded-xl" />
        ) : (
          <ListingGridSkeleton />
        )}
      </div>
    </div>
  );
}
