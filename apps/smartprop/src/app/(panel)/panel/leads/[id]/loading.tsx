import { MESSAGES } from "@/modules/lead/messages";
import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";

/** Estado "cargando" del detalle de un lead (P5): ficha y linea de tiempo. */
export default function LeadDetailLoading() {
  return (
    <LoadingRegion label={MESSAGES.detail.loading}>
      <SkeletonHeader action />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <SkeletonCard height="h-72" />
        <SkeletonCard height="h-40" />
      </div>
    </LoadingRegion>
  );
}
