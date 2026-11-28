import { LoadingRegion, Skeleton, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { STATEMENT_MESSAGES } from "@/modules/management/statements/messages";

/** Estado «cargando» de la cuenta corriente. */
export default function StatementLoading() {
  return (
    <LoadingRegion label={STATEMENT_MESSAGES.loading}>
      <SkeletonHeader />
      <Skeleton className="h-11 w-full max-w-lg" />
      <SkeletonCard height="h-64" />
    </LoadingRegion>
  );
}
