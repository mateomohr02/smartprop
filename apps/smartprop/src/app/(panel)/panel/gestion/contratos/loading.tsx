import {
  LoadingRegion,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/leases/messages";

/** Estado «cargando» de G4: titulo, filtros y filas (tarjetas en el celular, tabla en escritorio). */
export default function LeasesLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader action />
      <SkeletonFilters />
      <SkeletonRows />
    </LoadingRegion>
  );
}
