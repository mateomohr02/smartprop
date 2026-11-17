import { MESSAGES } from "@/modules/blog/messages";
import {
  LoadingRegion,
  SkeletonFilters,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" del blog: lista de notas. */
export default function BlogLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader action />
      <SkeletonFilters />
      <SkeletonRows />
    </LoadingRegion>
  );
}
