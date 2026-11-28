import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { EXPENSE_MESSAGES } from "@/modules/management/expenses/messages";

/** Estado «cargando» de G9: titulo, filtros y filas. */
export default function ExpensesLoading() {
  return (
    <LoadingRegion label={EXPENSE_MESSAGES.list.loading}>
      <SkeletonHeader action />
      <Skeleton className="h-11 w-full max-w-sm" />
      <SkeletonCard height="h-56" />
    </LoadingRegion>
  );
}
