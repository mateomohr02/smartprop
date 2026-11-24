import type { ListingsLoadingViewProps, ListingsPageViewProps } from "../types";
import { ED_H1, ED_WRAP } from "./ui";

/** Listado: cabecera de seccion con el titular (`h1`) enorme, un filete firme debajo y el resultado de la pagina. */
export function EditorialListingsPage({ title, children }: ListingsPageViewProps) {
  return (
    <>
      <div className={`${ED_WRAP} pt-14 pb-8 sm:pt-20 sm:pb-10`}>
        <h1 className={`${ED_H1} text-balance`}>{title}</h1>
        <div aria-hidden="true" className="bg-foreground mt-8 h-px w-full sm:mt-10" />
      </div>
      {children}
    </>
  );
}

/** Esqueleto del listado: el panel de filtros y las tarjetas con su proporcion final (sin salto de layout). */
export function EditorialListingsLoading({ loadingLabel, mapView }: ListingsLoadingViewProps) {
  return (
    <div className={`${ED_WRAP} pt-4 pb-24`}>
      <p role="status" className="sr-only">
        {loadingLabel}
      </p>
      <div className="grid items-start gap-6 md:grid-cols-[19rem_1fr] md:gap-12">
        <div className="sp-skeleton h-12 w-32 md:h-[28rem] md:w-auto" />
        {mapView ? (
          <div className="sp-skeleton h-[32rem] w-full" />
        ) : (
          <ul aria-hidden="true" className="grid gap-x-6 gap-y-14 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="flex flex-col gap-4">
                <div className="sp-skeleton aspect-[4/5] w-full" />
                <div className="sp-skeleton h-3 w-1/3" />
                <div className="sp-skeleton h-8 w-4/5" />
                <div className="sp-skeleton h-6 w-1/2" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
