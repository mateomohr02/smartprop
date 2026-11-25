import type { ListingsLoadingViewProps, ListingsPageViewProps } from "../types";
import { EssentialGridSkeleton } from "./listing-grid";
import { Dim, H1, WRAP } from "./parts";

/** Listado (S2): titulo (`h1`) con su linea de medida y, debajo, el resultado (dentro de su `Suspense`). */
export function EssentialListingsPage({ title, children }: ListingsPageViewProps) {
  return (
    <>
      <div className="text-foreground pt-8 pb-6 sm:pt-12 sm:pb-8">
        <div className={`${WRAP} flex items-center gap-6`}>
          <h1 className={H1}>{title}</h1>
          <Dim className="hidden min-w-8 flex-1 sm:block" />
        </div>
      </div>
      {children}
    </>
  );
}

/** Esqueleto del listado: panel de filtros y filas (o mapa) con su forma final, sin salto de layout. */
export function EssentialListingsLoading({ loadingLabel, mapView }: ListingsLoadingViewProps) {
  return (
    <div className={`${WRAP} pt-2 pb-8`}>
      <p role="status" className="sr-only">
        {loadingLabel}
      </p>
      <div className="grid items-start gap-4 md:grid-cols-[19rem_minmax(0,1fr)] md:gap-8">
        <div className="sp-skeleton h-12 w-32 md:h-[26rem] md:w-auto" />
        {mapView ? (
          <div className="sp-skeleton h-[32rem] w-full" />
        ) : (
          <EssentialGridSkeleton context="results" />
        )}
      </div>
    </div>
  );
}
