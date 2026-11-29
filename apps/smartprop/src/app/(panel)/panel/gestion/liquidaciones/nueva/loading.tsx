import {
  LoadingRegion,
  SkeletonCard,
  SkeletonForm,
  SkeletonHeader,
} from "@/components/ui/skeleton";
import { SETTLEMENT_MESSAGES } from "@/modules/management/settlements/messages";

/** Estado «cargando» de «Nueva liquidación»: título, formulario y pendiente. */
export default function NewSettlementLoading() {
  return (
    <LoadingRegion label={SETTLEMENT_MESSAGES.create.loading}>
      <SkeletonHeader />
      <SkeletonForm />
      <SkeletonCard height="h-40" />
    </LoadingRegion>
  );
}
