import { draftMode } from "next/headers";
import { after } from "next/server";
import { getPublicEnv, getVisitorConfig } from "@/config/env";
import { apiSend } from "@/lib/api/client";
import { handleBeacon, type BeaconHandlerDeps } from "@/lib/metrics/handle-beacon";

/** Solo produccion y fuera del modo borrador (L05); el trabajo contra la API sigue despues de responder. */
const beaconDeps: BeaconHandlerDeps = {
  enabled: async () => getPublicEnv().isProduction && !(await draftMode()).isEnabled,
  visitor: getVisitorConfig,
  send: apiSend,
  defer: (task) => after(task),
};

/**
 * `POST /api/e` (L05): el beacon de metricas. Mismo origen que la pagina; reenvia firmado a `POST /public/events`
 * despues de responder (el navegador nunca espera a la API). Sin cookies ni storage.
 */
export async function POST(request: Request): Promise<Response> {
  return handleBeacon(request, beaconDeps);
}
