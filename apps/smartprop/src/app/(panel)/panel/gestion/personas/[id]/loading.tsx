import { LoadingRegion, SkeletonForm, SkeletonHeader } from "@/components/ui/skeleton";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";

/** Estado "cargando" del alta y la edicion de una persona. */
export default function PersonFormLoading() {
  return (
    <LoadingRegion label={PEOPLE_MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonForm fields={6} />
    </LoadingRegion>
  );
}
