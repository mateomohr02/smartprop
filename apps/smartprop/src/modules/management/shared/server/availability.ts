import "server-only";
import { cache } from "react";
import { z } from "zod";
import { FEATURE_KEYS, PersonListDtoSchema, type FeatureKey } from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { isFeatureOff, load } from "./load";

export type ManagementAvailability = "on" | "off" | "unknown";

/**
 * Features de la inmobiliaria segun `GET /session` (`tenant.features`). El campo es nuevo y opcional (cambio por
 * *expand*): `PanelSessionDto` todavia puede no declararlo, asi que se lee con un schema local. Se tipa como lista de
 * textos y se filtra contra las claves conocidas: una clave nueva de la API no tumba el panel.
 */
const SessionFeaturesSchema = z.object({
  tenant: z.object({ features: z.array(z.string()).optional() }).nullable(),
});

/** `null` si la sesion no informa features (API anterior al cambio) o no se pudo leer. */
async function readSessionFeatures(returnTo: string): Promise<readonly FeatureKey[] | null> {
  const result = await load(() =>
    authedRequest("/session", { schema: SessionFeaturesSchema, context: "render", returnTo }),
  );
  const features = result.ok ? result.data.tenant?.features : undefined;
  if (!features) return null;
  return FEATURE_KEYS.filter((key) => features.includes(key));
}

/** Respaldo: lectura minima de la gestion para deducir la feature (solo si la sesion no trae `features`). */
async function probeManagement(returnTo: string): Promise<ManagementAvailability> {
  const result = await load(() =>
    authedRequest("/management/people?pageSize=1", {
      schema: PersonListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
  if (result.ok) return "on";
  return isFeatureOff(result) ? "off" : "unknown";
}

/**
 * Si la gestion esta habilitada para la inmobiliaria. Primero lee `session.tenant.features`; solo si el campo no
 * viene usa la llamada de prueba como respaldo: `off` unicamente con 403 `FEATURE_NOT_AVAILABLE`; cualquier otro
 * fallo (red, 5xx, rol) es `unknown` y el menu no ofrece el grupo. Esto solo ordena la pantalla: la API vuelve a
 * decidir en cada lectura y escritura.
 *
 * `cache` de React la comparte entre el layout del panel, el de `/panel/gestion` y las paginas de un mismo pedido.
 */
export const loadManagementAvailability = cache(
  async (returnTo: string): Promise<ManagementAvailability> => {
    const features = await readSessionFeatures(returnTo);
    if (features) return features.includes("management") ? "on" : "off";
    return probeManagement(returnTo);
  },
);

/** Features que el shell necesita para el menu del panel. */
export async function loadPanelFeatures(returnTo: string): Promise<readonly FeatureKey[]> {
  return (await loadManagementAvailability(returnTo)) === "on" ? ["management"] : [];
}
