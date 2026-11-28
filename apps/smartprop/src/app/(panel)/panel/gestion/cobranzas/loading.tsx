import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";

/** Estado «cargando» de G6: titulo, filtros y filas. */
export default function CollectionsLoading() {
  return (
    <LoadingRegion label={COLLECTION_MESSAGES.list.loading}>
      <SkeletonHeader action />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
