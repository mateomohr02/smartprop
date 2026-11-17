import { MESSAGES } from "@/modules/billing/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" de P8: resumen del plan, planes y pagos. */
export default function SubscriptionLoading() {
  return (
    <LoadingRegion label={MESSAGES.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-28" />
      <div className="grid gap-4 md:grid-cols-2">
        <SkeletonCard height="h-44" />
        <SkeletonCard height="h-44" />
      </div>
      <SkeletonRows rows={3} />
    </LoadingRegion>
  );
}
