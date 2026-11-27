import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/leases/messages";

/** Estado «cargando» de G5: titulo, acciones y las tarjetas de datos. */
export default function LeaseDetailLoading() {
  return (
    <LoadingRegion label={MESSAGES.detail.loading}>
      <SkeletonHeader action />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonCard height="h-32" />
        <SkeletonCard height="h-32" />
        <SkeletonCard height="h-56" />
        <SkeletonCard height="h-56" />
      </div>
    </LoadingRegion>
  );
}
