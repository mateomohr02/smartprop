import {
  LoadingRegion,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";

/** Estado "cargando" de G2. */
export default function PeopleLoading() {
  return (
    <LoadingRegion label={PEOPLE_MESSAGES.list.loading}>
      <SkeletonHeader action />
      <SkeletonFilters />
      <SkeletonRows />
    </LoadingRegion>
  );
}
