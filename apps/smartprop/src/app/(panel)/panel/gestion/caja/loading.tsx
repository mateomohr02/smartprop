import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { CASH_MESSAGES } from "@/modules/management/cash/messages";

/** Estado «cargando» de G10: titulo, totales y filas. */
export default function CashBoxLoading() {
  return (
    <LoadingRegion label={CASH_MESSAGES.list.loading}>
      <SkeletonHeader action />
      <Skeleton className="h-20 w-full max-w-lg" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
