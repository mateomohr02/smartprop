import { MESSAGES } from "@/modules/metric/messages";
import {
  LoadingRegion,
  SkeletonForm,
  SkeletonHeader,
  SkeletonRows,
} from "@/components/ui/skeleton";

/** Estado "cargando" de P7: generador de links con UTM. */
export default function LinksLoading() {
  return (
    <LoadingRegion label={MESSAGES.shared.loading}>
      <SkeletonHeader />
      <SkeletonForm fields={4} />
      <SkeletonRows rows={3} />
    </LoadingRegion>
  );
}
