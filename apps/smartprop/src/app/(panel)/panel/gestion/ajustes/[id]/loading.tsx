import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/adjustments/messages";

/** Estado «cargando» del detalle de un ajuste. */
export default function AdjustmentDetailLoading() {
  return (
    <LoadingRegion label={MESSAGES.detail.loading}>
      <SkeletonHeader action />
      <SkeletonCard height="h-64" />
    </LoadingRegion>
  );
}
