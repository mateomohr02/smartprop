import { LoadingRegion, SkeletonCard, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/management/settings/messages";

/** Estado «cargando» de G15: titulo y las secciones del formulario. */
export default function SettingsLoading() {
  return (
    <LoadingRegion label={MESSAGES.loading}>
      <SkeletonHeader />
      <SkeletonCard height="h-20" />
      <SkeletonCard height="h-16" />
      <SkeletonCard height="h-24" />
    </LoadingRegion>
  );
}
