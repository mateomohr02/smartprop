import { MESSAGES } from "@/modules/blog/messages";
import {
  LoadingRegion,
  SkeletonCard,
  SkeletonForm,
  SkeletonHeader,
} from "@/components/ui/skeleton";

/** Estado "cargando" del editor de notas. */
export default function EditPostLoading() {
  return (
    <LoadingRegion label={MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonForm fields={3} />
      <SkeletonCard height="h-64" />
    </LoadingRegion>
  );
}
