import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { IMPORT_MESSAGES } from "@/modules/management/imports/messages";

/** Estado «cargando» de G14: titulo, pasos y las tarjetas de plantilla y subida. */
export default function ImportLoading() {
  return (
    <LoadingRegion label={IMPORT_MESSAGES.loading}>
      <SkeletonHeader />
      <Skeleton className="h-16 w-full" />
      <SkeletonCard height="h-72" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
