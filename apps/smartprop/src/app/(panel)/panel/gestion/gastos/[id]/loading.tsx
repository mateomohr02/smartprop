import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { EXPENSE_MESSAGES } from "@/modules/management/expenses/messages";

/** Estado «cargando» de la ficha de un gasto. */
export default function ExpenseLoading() {
  return (
    <LoadingRegion label={EXPENSE_MESSAGES.detail.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-40" />
      <SkeletonCard height="h-40" />
    </LoadingRegion>
  );
}
