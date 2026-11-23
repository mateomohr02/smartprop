import { MESSAGES } from "@/modules/property/messages";
import { LoadingRegion, SkeletonForm, SkeletonHeader } from "@/components/ui/skeleton";

/** Estado "cargando" de la ficha de la propiedad (D34). */
export default function PropertyDetailLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonForm fields={6} />
    </LoadingRegion>
  );
}
