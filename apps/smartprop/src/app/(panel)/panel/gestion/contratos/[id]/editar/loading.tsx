import { LoadingRegion, SkeletonForm, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/leases/messages";

/** Estado «cargando» de la edicion de un borrador. */
export default function EditLeaseLoading() {
  return (
    <LoadingRegion label={MESSAGES.detail.loading}>
      <SkeletonHeader />
      <SkeletonForm />
    </LoadingRegion>
  );
}
