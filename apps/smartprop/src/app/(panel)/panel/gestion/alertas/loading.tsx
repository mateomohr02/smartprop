import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/alerts/messages";

/** Estado «cargando» de G12: titulo, resumen, filtros y alertas. */
export default function AlertsLoading() {
  return (
    <LoadingRegion label={MESSAGES.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-20" />
      <Skeleton className="h-11 w-full max-w-md" />
      <SkeletonCard height="h-28" />
      <SkeletonCard height="h-28" />
    </LoadingRegion>
  );
}
