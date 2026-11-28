import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";

/** Estado «cargando» de la pestaña Cobros: titulo, pestañas, deuda y cobros. */
export default function LeasePaymentsLoading() {
  return (
    <LoadingRegion label={COLLECTION_MESSAGES.list.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-40" />
      <SkeletonCard height="h-40" />
    </LoadingRegion>
  );
}
