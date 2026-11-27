import { LoadingRegion, SkeletonForm, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/leases/messages";

/** Estado «cargando» del alta guiada. */
export default function NewLeaseLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonForm />
    </LoadingRegion>
  );
}
