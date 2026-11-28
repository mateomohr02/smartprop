import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { CASH_MESSAGES } from "@/modules/management/cash/messages";

/** Estado «cargando» de los movimientos de una caja. */
export default function CashMovementsLoading() {
  return (
    <LoadingRegion label={CASH_MESSAGES.movements.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-lg" />
      <SkeletonCard height="h-64" />
    </LoadingRegion>
  );
}
