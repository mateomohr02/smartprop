import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/installments/messages";

/** Estado «cargando» del detalle de una cuota. */
export default function InstallmentDetailLoading() {
  return (
    <LoadingRegion label={MESSAGES.detail.loading}>
      <SkeletonHeader action />
      <SkeletonCard height="h-32" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
