import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { SETTLEMENT_MESSAGES } from "@/modules/management/settlements/messages";

/** Estado «cargando» del detalle de una liquidación: título, resumen y líneas. */
export default function SettlementDetailLoading() {
  return (
    <LoadingRegion label={SETTLEMENT_MESSAGES.detail.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-32" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
