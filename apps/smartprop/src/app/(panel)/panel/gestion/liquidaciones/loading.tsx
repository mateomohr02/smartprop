import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { SETTLEMENT_MESSAGES } from "@/modules/management/settlements/messages";

/** Estado «cargando» de G8: título, filtros y filas. */
export default function SettlementsLoading() {
  return (
    <LoadingRegion label={SETTLEMENT_MESSAGES.list.loading}>
      <SkeletonHeader action />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
