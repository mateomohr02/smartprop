import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";

/** Estado «cargando» del detalle de un cobro. */
export default function PaymentDetailLoading() {
  return (
    <LoadingRegion label={COLLECTION_MESSAGES.detail.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-40" />
      <SkeletonCard height="h-32" />
    </LoadingRegion>
  );
}
