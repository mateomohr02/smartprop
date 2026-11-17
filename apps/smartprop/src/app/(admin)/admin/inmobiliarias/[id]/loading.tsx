import { MESSAGES } from "@/modules/admin/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonHeader,
  SkeletonKpis,
} from "@/components/ui/skeleton";

/** Estado "cargando" del detalle de una inmobiliaria. */
export default function TenantDetailLoading() {
  return (
    <LoadingRegion label={MESSAGES.common.loading}>
      <SkeletonHeader />
      <SkeletonKpis count={3} />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
