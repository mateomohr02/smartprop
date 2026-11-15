import { draftMode } from "next/headers";
import { after } from "next/server";
import { getPublicEnv, getVisitorConfig } from "@/config/env";
import { apiSend } from "@/lib/api/client";
import { handleSearchBeacon } from "@/lib/metrics/handle-beacon";

/** `POST /api/e/s`: la busqueda del listado hacia `POST /public/searches` (L05, D3). Ver `handleSearchBeacon`. */
export async function POST(request: Request): Promise<Response> {
  return handleSearchBeacon(request, {
    enabled: async () => getPublicEnv().isProduction && !(await draftMode()).isEnabled,
    visitor: getVisitorConfig,
    send: apiSend,
    defer: (task) => after(task),
  });
}
