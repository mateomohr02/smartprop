import { MESSAGES } from "@/modules/admin/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" de Indices (B5). */
export default function IndexesLoading() {
  return (
    <LoadingRegion label={MESSAGES.common.loading}>
      <SkeletonHeader action />
      <SkeletonCard height="h-24" />
      <SkeletonRows rows={6} />
    </LoadingRegion>
  );
}
