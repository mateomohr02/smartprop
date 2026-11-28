import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { REPORT_MESSAGES } from "@/modules/management/reports/messages";

/** Estado «cargando» de G13: titulo, pestañas, totales y filas. */
export default function ReportsLoading() {
  return (
    <LoadingRegion label={REPORT_MESSAGES.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-lg" />
      <Skeleton className="h-20 w-full max-w-lg" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
