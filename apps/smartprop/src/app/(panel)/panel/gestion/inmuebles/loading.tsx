import {
  LoadingRegion,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";

/** Estado "cargando" de G3 (la lista y la ficha de titulares). */
export default function ManagedPropertiesLoading() {
  return (
    <LoadingRegion label={PEOPLE_MESSAGES.properties.loading}>
      <SkeletonHeader action />
      <SkeletonFilters />
      <SkeletonRows />
    </LoadingRegion>
  );
}
