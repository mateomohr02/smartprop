import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { TRANSFER_MESSAGES } from "@/modules/management/cash/transfer-messages";

/** Estado «cargando» de los traspasos (G10): titulo, secciones y filas. */
export default function CashTransfersLoading() {
  return (
    <LoadingRegion label={TRANSFER_MESSAGES.list.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
