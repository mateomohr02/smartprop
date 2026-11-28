import {
  LoadingRegion,
  SkeletonCard,
  SkeletonForm,
  SkeletonHeader,
} from "@/components/ui/skeleton";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";

/** Estado «cargando» de «Registrar cobro»: titulo, deuda y formulario. */
export default function NewCollectionLoading() {
  return (
    <LoadingRegion label={COLLECTION_MESSAGES.list.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-40" />
      <SkeletonForm />
    </LoadingRegion>
  );
}
