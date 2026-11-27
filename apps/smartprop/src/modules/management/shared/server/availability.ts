import "server-only";
import { cache } from "react";
import { PersonListDtoSchema, type FeatureKey } from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { isFeatureOff, load } from "./load";

export type ManagementAvailability = "on" | "off" | "unknown";

/**
 * Si la gestion esta habilitada para la inmobiliaria: `off` solo con 403 `FEATURE_NOT_AVAILABLE`; cualquier otro
 * fallo (red, 5xx, rol) es `unknown` y el menu no ofrece el grupo.
 *
 * Hoy la API no publica las features en `GET /session` (solo `userId`, `role`, `tenantId` y la zona horaria), asi que
 * el panel las deduce con una lectura minima (`GET /management/people?pageSize=1`). Cuando `PanelSessionDto` incluya
 * las features (cambio por *expand*), esta es la unica funcion que hay que cambiar. Esto solo ordena la pantalla: la
 * API vuelve a decidir en cada lectura y escritura.
 *
 * `cache` de React la comparte entre el layout del panel, el de `/panel/gestion` y las paginas de un mismo pedido.
 */
export const loadManagementAvailability = cache(
  async (returnTo: string): Promise<ManagementAvailability> => {
    const result = await load(() =>
      authedRequest("/management/people?pageSize=1", {
        schema: PersonListDtoSchema,
        context: "render",
        returnTo,
      }),
    );
    if (result.ok) return "on";
    return isFeatureOff(result) ? "off" : "unknown";
  },
);

/** Features que el shell necesita para el menu del panel. */
export async function loadPanelFeatures(returnTo: string): Promise<readonly FeatureKey[]> {
  return (await loadManagementAvailability(returnTo)) === "on" ? ["management"] : [];
}
