import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { COVERAGE_MESSAGES } from "@/modules/management/cash/transfer-messages";

/** Estado «cargando» de la cobertura de terceros (G10). */
export default function CashCoverageLoading() {
  return (
    <LoadingRegion label={COVERAGE_MESSAGES.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-64" />
    </LoadingRegion>
  );
}
