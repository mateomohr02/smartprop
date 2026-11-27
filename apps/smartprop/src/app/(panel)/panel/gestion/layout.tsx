import { FeatureUnavailable } from "@/modules/management/shared/components/screen-states";
import { loadManagementAvailability } from "@/modules/management/shared/server/availability";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

export const dynamic = "force-dynamic";

/**
 * Guarda de la gestion inmobiliaria: con la feature `management` apagada para la inmobiliaria, todas las rutas de
 * `/panel/gestion/**` muestran el estado "sin feature" (no un error). Es orden de pantalla, no el control de acceso: la
 * API responde 403 `FEATURE_NOT_AVAILABLE` a cada lectura y escritura. Si no se puede saber (red, 5xx), cada pantalla
 * resuelve su propio error al cargar sus datos.
 */
export default async function ManagementLayout({ children }: { children: React.ReactNode }) {
  const availability = await loadManagementAvailability(MANAGEMENT_ROUTES.home);
  if (availability === "off") return <FeatureUnavailable />;
  return children;
}
