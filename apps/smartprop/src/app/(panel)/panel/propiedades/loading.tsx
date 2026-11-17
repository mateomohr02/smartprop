import { MESSAGES } from "@/modules/property/messages";
import {
  LoadingRegion,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" de P2: titulo, filtros y filas (tarjetas en movil, tabla en escritorio). */
export default function PropertiesLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader action />
      <SkeletonFilters />
      <SkeletonRows />
    </LoadingRegion>
  );
}
