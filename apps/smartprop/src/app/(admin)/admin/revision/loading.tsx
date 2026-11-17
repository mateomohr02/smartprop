import { MESSAGES } from "@/modules/admin/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" de la revision y errores (B3). */
export default function ReviewLoading() {
  return (
    <LoadingRegion label={MESSAGES.common.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-24" />
      <SkeletonRows rows={4} />
    </LoadingRegion>
  );
}
