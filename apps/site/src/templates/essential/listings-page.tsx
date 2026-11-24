import type { ListingsLoadingViewProps, ListingsPageViewProps } from "../types";
import { EssentialGridSkeleton } from "./listing-grid";
import { H1, WRAP } from "./parts";

/** Listado (S2): franja delgada con el titulo (`h1`) y, debajo, el resultado (dentro de su `Suspense`). */
export function EssentialListingsPage({ title, children }: ListingsPageViewProps) {
  return (
    <>
      <div className="border-line border-b py-5 sm:py-7">
        <div className={WRAP}>
          <h1 className={H1}>{title}</h1>
        </div>
      </div>
      {children}
    </>
  );
}

/** Esqueleto del listado: panel de filtros y grilla (o mapa) con su forma final, sin salto de layout. */
export function EssentialListingsLoading({ loadingLabel, mapView }: ListingsLoadingViewProps) {
  return (
    <div className={`${WRAP} pt-5 pb-8`}>
      <p role="status" className="sr-only">
        {loadingLabel}
      </p>
      <div className="grid items-start gap-4 md:grid-cols-[19rem_minmax(0,1fr)] md:gap-8">
        <div className="sp-skeleton h-12 w-32 md:h-[26rem] md:w-auto" />
        {mapView ? (
          <div className="sp-skeleton h-[32rem] w-full rounded-md" />
        ) : (
          <EssentialGridSkeleton context="results" />
        )}
      </div>
    </div>
  );
}
