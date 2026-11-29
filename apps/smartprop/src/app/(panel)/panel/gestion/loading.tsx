import {
  LoadingRegion,
  SkeletonCard,
  SkeletonHeader,
  SkeletonKpis,
} from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/overview/messages";

/** Estado «cargando» de G1: titulo, indicadores y los cuatro bloques. */
export default function OverviewLoading() {
  return (
    <LoadingRegion label={MESSAGES.loading}>
      <SkeletonHeader />
      <SkeletonKpis count={3} />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonCard height="h-40" />
        <SkeletonCard height="h-40" />
        <SkeletonCard height="h-32" />
        <SkeletonCard height="h-32" />
      </div>
    </LoadingRegion>
  );
}
