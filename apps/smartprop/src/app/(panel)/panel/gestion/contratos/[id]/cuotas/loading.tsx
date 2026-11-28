import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/installments/messages";

/** Estado «cargando» de la pestaña Cuotas: titulo, pestañas y filas. */
export default function LeaseInstallmentsLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
