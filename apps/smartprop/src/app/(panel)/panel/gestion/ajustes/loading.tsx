import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/adjustments/messages";

/** Estado «cargando» de G7: titulo, filtros y filas. */
export default function AdjustmentsLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-lg" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
