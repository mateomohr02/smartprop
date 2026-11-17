import { MESSAGES } from "@/modules/admin/messages";
import {
  LoadingRegion,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" del backoffice: titulo, filtros y filas. */
export default function AdminLoading() {
  return (
    <LoadingRegion label={MESSAGES.common.loading}>
      <SkeletonHeader action />
      <SkeletonFilters />
      <SkeletonRows />
    </LoadingRegion>
  );
}
