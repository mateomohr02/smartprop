import { MESSAGES } from "@/modules/metric/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonKpis,
} from "@/components/ui/skeleton";

/** Estado "cargando" de P6. */
export default function MetricsPageLoading() {
  return (
    <LoadingRegion label={MESSAGES.shared.loading}>
      <SkeletonHeader />
      <SkeletonFilters />
      <SkeletonKpis />
      <SkeletonCard height="h-52" />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonCard height="h-40" />
        <SkeletonCard height="h-40" />
      </div>
    </LoadingRegion>
  );
}
