import { MESSAGES } from "@/modules/property/messages";
import { LoadingRegion, SkeletonForm, SkeletonHeader } from "@/components/ui/skeleton";

/** Estado "cargando" del asistente de propiedad (P3). */
export default function EditPropertyLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonForm fields={6} />
    </LoadingRegion>
  );
}
