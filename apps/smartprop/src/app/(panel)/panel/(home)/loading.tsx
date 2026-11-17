import { MESSAGES } from "@/modules/metric/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonHeader,
  SkeletonKpis,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" de P1: misma forma que la pantalla (saludo, KPIs, grafico, consultas). */
export default function HomeLoading() {
  return (
    <LoadingRegion label={MESSAGES.shared.loading}>
      <SkeletonHeader />
      <SkeletonKpis />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonCard height="h-44" />
        <SkeletonCard height="h-44" />
      </div>
      <SkeletonRows rows={4} />
    </LoadingRegion>
  );
}
