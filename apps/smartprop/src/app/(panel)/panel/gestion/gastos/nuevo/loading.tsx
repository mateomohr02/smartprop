import { LoadingRegion, SkeletonForm, SkeletonHeader } from "@/components/ui/skeleton";
import { EXPENSE_MESSAGES } from "@/modules/management/expenses/messages";

/** Estado «cargando» del alta de un gasto. */
export default function NewExpenseLoading() {
  return (
    <LoadingRegion label={EXPENSE_MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonForm fields={7} />
    </LoadingRegion>
  );
}
