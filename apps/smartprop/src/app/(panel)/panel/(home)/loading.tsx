import { MESSAGES } from "@/modules/metric/messages";
import { LoadingRegion, Skeleton, SkeletonCard, SkeletonRows } from "@/components/ui/skeleton";

/** Estado "cargando" de P1: misma forma que la pantalla (saludo, chips, tarjeta de visitas, KPIs, grafico, consultas). */
export default function HomeLoading() {
  return (
    <LoadingRegion label={MESSAGES.shared.loading}>
      <div className="space-y-3">
        <Skeleton className="h-8 w-44" />
        <div className="flex gap-2">
          <Skeleton className="h-11 w-24 rounded-full md:h-9" />
          <Skeleton className="h-11 w-24 rounded-full md:h-9" />
          <Skeleton className="h-11 w-24 rounded-full md:h-9" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card order-first col-span-2 space-y-3 p-4 md:p-5 lg:order-1 lg:col-span-1">
          <Skeleton className="size-10 rounded-full sm:size-11" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-14 w-full lg:hidden" />
        </div>
        {[0, 1].map((index) => (
          <div key={index} className="card space-y-3 p-4 md:p-5">
            <Skeleton className="size-10 rounded-full sm:size-11" />
            <Skeleton className="h-8 w-16" />
            <Skeleton className="h-4 w-24" />
          </div>
        ))}
        <div className="card col-span-2 flex items-center gap-4 p-4 md:p-5 lg:col-span-1 lg:block lg:space-y-3">
          <Skeleton className="size-10 shrink-0 rounded-full sm:size-11" />
          <div className="space-y-2 lg:space-y-3">
            <Skeleton className="h-7 w-12" />
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonCard height="h-44" />
        <SkeletonCard height="h-44" />
      </div>
      <SkeletonRows rows={4} />
    </LoadingRegion>
  );
}
